import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tmpRoot = path.join(os.tmpdir(), `bugboard-test-${process.pid}`);

beforeEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
  process.env.DATA_DIR = tmpRoot;
  process.env.DB_PATH = path.join(tmpRoot, "db", "test.sqlite");
  process.env.UPLOADS_DIR = path.join(tmpRoot, "uploads");
});

afterEach(async () => {
  const { resetDbForTests } = await import("../src/lib/db");
  resetDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("services integration", () => {
  it("runs setup → project → bug → transition loop", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };

    const user = await services.createUser(adminId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "App A",
      description: "demo",
    });
    services.addMember(adminId, project.id, user.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");

    const qaId = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };

    const bug = services.createBug(qaId, {
      projectId: project.id,
      title: "登录失败",
      body: "点登录无响应",
      priority: "p1",
    });
    expect(bug.status).toBe("pending");

    services.transitionBug(adminId, bug.id, "start_fix");
    let current = services.getBug(adminId, bug.id);
    expect(current.status).toBe("fixing");

    services.transitionBug(adminId, bug.id, "submit_fix", "已修复缓存");
    current = services.getBug(adminId, bug.id);
    expect(current.status).toBe("ready_to_release");

    services.transitionBug(adminId, bug.id, "release_fixes");
    current = services.getBug(adminId, bug.id);
    expect(current.status).toBe("awaiting_confirm");

    services.transitionBug(qaId, bug.id, "confirm_fix");
    current = services.getBug(qaId, bug.id);
    expect(current.status).toBe("confirmed");

    const stats = services.projectStats(adminId, project.id, 7);
    expect(stats.total).toBe(1);
    expect(stats.byStatus.confirmed).toBe(1);
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const inflowToday = stats.inflow.find((d) => d.day === today);
    expect(inflowToday).toMatchObject({
      fixing: 1,
      ready_to_release: 1,
      awaiting_confirm: 1,
      confirmed: 1,
    });

    const key = services.createApiKey(adminId, {
      name: "agent-qa",
      role: "user",
      projectIds: [project.id],
    });
    expect(key.rawKey.startsWith("bb_")).toBe(true);
  });

  it("lets an admin undo a wrong invalid mark and a premature fix", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-undo", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "qa-undo",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "App Undo",
      description: "demo",
    });
    services.addMember(adminId, project.id, user.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };
    const bug = services.createBug(qaId, {
      projectId: project.id,
      title: "列表空白",
      body: "打开列表没有数据",
      priority: "p2",
    });

    services.transitionBug(adminId, bug.id, "mark_invalid", "没看附件");
    expect(() =>
      services.transitionBug(qaId, bug.id, "reopen_invalid", "我想收回")
    ).toThrow(/需要管理员/);
    services.transitionBug(
      adminId,
      bug.id,
      "reopen_invalid",
      "漏看了附件里的报错截图"
    );
    expect(services.getBug(adminId, bug.id).status).toBe("pending");

    services.transitionBug(adminId, bug.id, "start_fix");
    services.transitionBug(adminId, bug.id, "submit_fix", "已改");
    expect(services.getBug(adminId, bug.id).status).toBe("ready_to_release");
    expect(() =>
      services.transitionBug(qaId, bug.id, "withdraw_fix", "我想收回")
    ).toThrow(/需要管理员/);
    services.transitionBug(
      adminId,
      bug.id,
      "withdraw_fix",
      "说明写早了，列表上还有一处要改"
    );
    expect(services.getBug(adminId, bug.id).status).toBe("fixing");

    services.transitionBug(adminId, bug.id, "submit_fix", "改完了");
    services.transitionBug(adminId, bug.id, "release_fixes");
    expect(services.getBug(adminId, bug.id).status).toBe("awaiting_confirm");
    expect(() => services.transitionBug(adminId, bug.id, "confirm_fix")).toThrow(
      /仅原报障人/
    );
  });

  it("lets a project admin confirm a ticket filed by an api key", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-agent-confirm", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const outsider = await services.createUser(adminId, {
      username: "account-admin-outsider",
      password: "secret1",
      role: "admin",
    });
    const member = await services.createUser(adminId, {
      username: "project-user",
      password: "secret1",
      role: "user",
    });
    const outsiderId = {
      kind: "user" as const,
      userId: outsider.id,
      role: "admin" as const,
      username: outsider.username,
    };
    const memberId = {
      kind: "user" as const,
      userId: member.id,
      role: "user" as const,
      username: member.username,
    };
    const project = services.createProject(adminId, {
      name: "Agent Confirm",
      description: "demo",
    });
    services.addMember(adminId, project.id, adminId.userId, "admin");
    services.addMember(adminId, project.id, member.id);
    const key = services.createApiKey(adminId, {
      name: "filing-agent",
      role: "user",
      projectIds: [project.id],
    });
    const keyId = {
      kind: "api_key" as const,
      apiKeyId: key.id,
      role: "user" as const,
      name: "filing-agent",
      projectIds: [project.id],
    };
    const bug = services.createBug(keyId, {
      projectId: project.id,
      title: "Agent 发现的空白页",
      body: "打开后没有内容",
    });
    services.transitionBug(adminId, bug.id, "start_fix");
    services.transitionBug(adminId, bug.id, "submit_fix", "已经补上内容");
    services.transitionBug(adminId, bug.id, "release_fixes");
    const waiting = services.getBug(adminId, bug.id);
    expect(waiting.status).toBe("awaiting_confirm");
    expect(services.bugActions(adminId, waiting)).toContain("confirm_fix");
    expect(services.bugActions(adminId, waiting)).not.toContain("reject_fix");
    expect(services.bugActions(keyId, waiting)).toEqual(
      expect.arrayContaining(["confirm_fix", "reject_fix"])
    );
    expect(services.bugActions(memberId, waiting)).not.toContain("confirm_fix");
    expect(services.bugActions(outsiderId, waiting)).not.toContain("confirm_fix");
    expect(() => services.transitionBug(outsiderId, bug.id, "confirm_fix")).toThrow(
      /仅原报障人或该项目的管理员/
    );
    services.transitionBug(adminId, bug.id, "confirm_fix", "本机已经看到内容");
    expect(services.getBug(adminId, bug.id).status).toBe("confirmed");
  });

  it("buckets daily stats by the Shanghai calendar day", async () => {
    const services = await import("../src/lib/services");
    const { getDb } = await import("../src/lib/db");
    const admin = await services.setupAdmin("admin-tz", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const project = services.createProject(adminId, { name: "时区", description: "" });
    const bug = services.createBug(adminId, {
      projectId: project.id,
      title: "刚过零点",
    });
    const shanghaiToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const justAfterMidnight = new Date(`${shanghaiToday}T00:30:00+08:00`).toISOString();
    const utcDay = justAfterMidnight.slice(0, 10);
    expect(utcDay).not.toBe(shanghaiToday);

    getDb()
      .prepare("UPDATE bugs SET created_at = ?, updated_at = ? WHERE id = ?")
      .run(justAfterMidnight, justAfterMidnight, bug.id);

    const stats = services.projectStats(adminId, project.id, 7);
    expect(stats.created.find((row) => row.day === shanghaiToday)?.count).toBe(1);
    expect(stats.created.find((row) => row.day === utcDay)?.count ?? 0).toBe(0);
  });

  it("splits daily trends by reporter and by the person who moved the bug", async () => {
    const services = await import("../src/lib/services");
    const { getDb } = await import("../src/lib/db");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    const qaId = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };
    const project = services.createProject(adminId, {
      name: "趋势",
      description: "",
    });
    services.addMember(adminId, project.id, user.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const filed = services.createBug(qaId, {
      projectId: project.id,
      title: "登录失败",
    });
    services.createBug(qaId, { projectId: project.id, title: "再次登录失败" });
    services.createBug(adminId, { projectId: project.id, title: "管理员发现的" });
    services.createBug(adminId, { projectId: project.id, title: "管理员第二张" });
    services.createBug(adminId, { projectId: project.id, title: "管理员第三张" });
    const key = services.createApiKey(adminId, {
      name: "agent-qa",
      role: "user",
      projectIds: [project.id],
    });
    const keyId = {
      kind: "api_key" as const,
      apiKeyId: key.id,
      role: "user" as const,
      name: "agent-qa",
      projectIds: [project.id],
    };
    services.createBug(keyId, { projectId: project.id, title: "代理提的" });
    services.createBug(keyId, { projectId: project.id, title: "代理第二张" });
    services.transitionBug(adminId, filed.id, "start_fix");

    const now = new Date().toISOString();
    const insertUser = getDb().prepare(
      `INSERT INTO users (username, password_hash, role, active, created_at, updated_at)
       VALUES (?, 'x', 'user', 1, ?, ?)`
    );
    const insertBug = getDb().prepare(
      `INSERT INTO bugs (project_id, public_id, title, body, priority, status, reporter_type, reporter_id, created_at, updated_at)
       VALUES (?, ?, ?, '', 'p2', 'pending', 'user', ?, ?, ?)`
    );
    for (let i = 1; i <= 5; i++) {
      const info = insertUser.run(`extra-${i}`, now, now);
      insertBug.run(
        project.id,
        `EX-${i}`,
        `额外 ${i}`,
        Number(info.lastInsertRowid),
        now,
        now
      );
    }

    const stats = services.projectStats(adminId, project.id, 7);
    const today = stats.created.find((row) => row.count > 0)?.day;
    expect(today).toBeTruthy();
    const at = (series: { label: string; counts: number[] }[], label: string) =>
      series.find((row) => row.label === label)?.counts[stats.created.findIndex((row) => row.day === today)] ?? 0;

    expect(at(stats.createdByReporter, "admin")).toBe(3);
    expect(at(stats.createdByReporter, "qa")).toBe(2);
    expect(at(stats.createdByReporter, "Key:agent-qa")).toBe(2);
    expect(stats.createdByReporter).toHaveLength(7);
    const other = stats.createdByReporter.find((row) => row.key === "other");
    expect(other?.label).toBe("其他");
    expect(other?.counts.reduce((sum, value) => sum + value, 0)).toBe(2);
    expect(
      stats.createdByReporter.reduce(
        (sum, row) => sum + row.counts.reduce((inner, value) => inner + value, 0),
        0
      )
    ).toBe(3 + 2 + 2 + 5);

    expect(stats.movedByActor.map((row) => row.label)).toEqual(["admin"]);
    expect(at(stats.movedByActor, "admin")).toBe(1);
    const inflowToday = stats.inflow.find((row) => row.day === today);
    expect(inflowToday?.fixing).toBe(1);
  });

  it("lets an admin rename a project and rewrite its description", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-edit", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "member",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "旧名称",
      description: "旧说明",
    });
    const member = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };

    expect(() =>
      services.updateProject(member, project.id, {
        name: "越权",
        description: "不行",
      })
    ).toThrow(/需要管理员/);

    const updated = services.updateProject(adminId, project.id, {
      name: "  新名称  ",
      description: "  新说明  ",
    });
    expect(updated.name).toBe("新名称");
    expect(updated.description).toBe("新说明");
    expect(updated.slug).toBe(project.slug);
    expect(updated.updated_at >= project.updated_at).toBe(true);

    const cleared = services.updateProject(adminId, project.id, {
      name: "新名称",
      description: "   ",
    });
    expect(cleared.description).toBe("");

    expect(() =>
      services.updateProject(adminId, project.id, { name: "  ", description: "x" })
    ).toThrow(/项目名称必填/);
  });

  it("accepts optional project profile fields when creating a project", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-create-profile", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };

    const project = services.createProject(adminId, {
      name: "新建带资料",
      description: "简要说明",
      code: "NEWP",
      product_manager: "  周产品  ",
      github_url: "https://github.com/acme/newp",
      default_branch: "main",
      tech_stack: "Next.js",
      verify_env: "dev",
      agent_notes: "  可先空着，后续按仓库补  ",
    });

    expect(project.product_manager).toBe("周产品");
    expect(project.github_url).toBe("https://github.com/acme/newp");
    expect(project.default_branch).toBe("main");
    expect(project.tech_stack).toBe("Next.js");
    expect(project.verify_env).toBe("dev");
    expect(project.agent_notes).toBe("可先空着，后续按仓库补");
    expect(project.experience_officer).toBe("");
    expect(project.dev_url).toBe("");

    expect(() =>
      services.createProject(adminId, {
        name: "坏验收环境",
        verify_env: "staging",
      })
    ).toThrow(/默认验收环境无效/);
  });

  it("stores the project profile people and agents both read", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-profile", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "member-profile",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, { name: "资料", description: "旧说明" });
    const member = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };

    expect(project.product_manager).toBe("");
    expect(project.github_url).toBe("");
    expect(() =>
      services.updateProject(member, project.id, {
        name: project.name,
        product_manager: "越权",
      })
    ).toThrow(/需要管理员/);

    const updated = services.updateProject(adminId, project.id, {
      name: project.name,
      product_manager: "  周产品  ",
      experience_officer: "体验官甲",
      github_url: "https://github.com/acme/soc",
      default_branch: "main",
      tech_stack: "Next.js",
      design_url: "https://www.figma.com/file/abc",
      docs_url: "https://example.com/prd",
      dev_url: "https://dev.example.com",
      test_url: "https://test.example.com",
      prod_url: "https://example.com",
      verify_env: "test",
      agent_notes: "  用测试环境验收  ",
    });
    expect(updated.product_manager).toBe("周产品");
    expect(updated.experience_officer).toBe("体验官甲");
    expect(updated.github_url).toBe("https://github.com/acme/soc");
    expect(updated.default_branch).toBe("main");
    expect(updated.tech_stack).toBe("Next.js");
    expect(updated.design_url).toBe("https://www.figma.com/file/abc");
    expect(updated.docs_url).toBe("https://example.com/prd");
    expect(updated.dev_url).toBe("https://dev.example.com");
    expect(updated.test_url).toBe("https://test.example.com");
    expect(updated.prod_url).toBe("https://example.com");
    expect(updated.verify_env).toBe("test");
    expect(updated.agent_notes).toBe("用测试环境验收");
    expect(updated.description).toBe("旧说明");

    const kept = services.updateProject(adminId, project.id, { name: "改名" });
    expect(kept.name).toBe("改名");
    expect(kept.github_url).toBe("https://github.com/acme/soc");
    expect(kept.product_manager).toBe("周产品");

    const cleared = services.updateProject(adminId, project.id, {
      name: "改名",
      product_manager: "   ",
    });
    expect(cleared.product_manager).toBe("");
    expect(cleared.test_url).toBe("https://test.example.com");

    expect(() =>
      services.updateProject(adminId, project.id, {
        name: "改名",
        verify_env: "staging",
      })
    ).toThrow(/默认验收环境无效/);
    expect(() =>
      services.updateProject(adminId, project.id, {
        name: "改名",
        agent_notes: "字".repeat(2001),
      })
    ).toThrow(/不能超过 2000/);

    const partial = services.updateProject(adminId, project.id, {
      github_url: "https://github.com/acme/soc",
      default_branch: "main",
    });
    expect(partial.name).toBe("改名");
    expect(partial.github_url).toBe("https://github.com/acme/soc");
    expect(partial.default_branch).toBe("main");
    expect(partial.test_url).toBe("https://test.example.com");
  });

  it("stores design and requirement files members can open", async () => {
    const services = await import("../src/lib/services");
    const docs = await import("../src/lib/project-documents");
    const admin = await services.setupAdmin("admin-docs", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "member-docs",
      password: "secret1",
      role: "user",
    });
    const outsiderUser = await services.createUser(adminId, {
      username: "outsider-docs",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, { name: "文档项目" });
    services.addMember(adminId, project.id, user.id);
    const member = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };
    const outsider = {
      kind: "user" as const,
      userId: outsiderUser.id,
      role: "user" as const,
      username: outsiderUser.username,
    };

    expect(() =>
      docs.addProjectDocuments(member, project.id, "design", [
        { filename: "a.pdf", mime: "application/pdf", buffer: Buffer.from("%PDF") },
      ])
    ).toThrow(/需要管理员/);

    const saved = docs.addProjectDocuments(adminId, project.id, "docs", [
      {
        filename: "需求说明.txt",
        mime: "text/plain",
        buffer: Buffer.from("验收看这一份"),
      },
    ]);
    expect(saved).toHaveLength(1);
    expect(saved[0].kind).toBe("docs");
    expect(saved[0].filename).toBe("需求说明.txt");
    expect(saved[0]).not.toHaveProperty("storage_path");

    const opened = docs.readProjectDocument(member, project.id, saved[0].id);
    expect(fs.readFileSync(opened.absolutePath, "utf8")).toBe("验收看这一份");
    expect(() => docs.readProjectDocument(outsider, project.id, saved[0].id)).toThrow(/无权/);
    expect(() =>
      docs.addProjectDocuments(adminId, project.id, "notes", [
        { filename: "a.txt", mime: "text/plain", buffer: Buffer.from("x") },
      ])
    ).toThrow(/文档类型无效/);

    expect(docs.deleteProjectDocument(adminId, project.id, saved[0].id)).toEqual([]);
    expect(fs.existsSync(opened.absolutePath)).toBe(false);

    const design = docs.addProjectDocuments(adminId, project.id, "design", [
      { filename: "稿.pdf", mime: "application/pdf", buffer: Buffer.from("%PDF") },
    ]);
    const designFile = docs.readProjectDocument(adminId, project.id, design[0].id);
    const superId = { ...adminId, role: "superadmin" as const };
    services.deleteProject(superId, project.id);
    expect(fs.existsSync(designFile.absolutePath)).toBe(false);
    expect(() => docs.listProjectDocuments(adminId, project.id)).toThrow(/不存在/);
  });

  it("blocks user from accessing unassigned project", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin2", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "outsider",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, { name: "Secret" });
    const outsider = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };
    expect(() => services.getProject(outsider, project.id)).toThrow(/无权/);
  });

  it("supports api key edit, disable, regenerate, and delete", async () => {
    const services = await import("../src/lib/services");
    const { resolveApiKeyIdentity } = await import("../src/lib/auth");
    const { getDb } = await import("../src/lib/db");

    const admin = await services.setupAdmin("admin-keys", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const p1 = services.createProject(adminId, { name: "P1" });
    const p2 = services.createProject(adminId, { name: "P2" });
    const created = services.createApiKey(adminId, {
      name: "agent",
      role: "user",
      projectIds: [p1.id],
    });

    expect(resolveApiKeyIdentity(`Bearer ${created.rawKey}`)?.apiKeyId).toBe(
      created.id
    );
    expect(
      services.listApiKeys(adminId).find((k) => k.id === created.id)?.use_count
    ).toBe(1);
    resolveApiKeyIdentity(`Bearer ${created.rawKey}`);
    expect(
      services.listApiKeys(adminId).find((k) => k.id === created.id)?.use_count
    ).toBe(2);

    services.updateApiKey(adminId, created.id, {
      name: "agent-renamed",
      projectIds: [p1.id, p2.id],
    });
    const listed = services.listApiKeys(adminId);
    const row = listed.find((k) => k.id === created.id)!;
    expect(row.name).toBe("agent-renamed");
    const bound = (
      getDb()
        .prepare(
          "SELECT project_id FROM api_key_projects WHERE api_key_id = ? ORDER BY project_id"
        )
        .all(created.id) as { project_id: number }[]
    ).map((r) => r.project_id);
    expect(bound).toEqual([p1.id, p2.id].sort((a, b) => a - b));

    services.updateApiKey(adminId, created.id, { disabled: true });
    expect(resolveApiKeyIdentity(`Bearer ${created.rawKey}`)).toBeNull();
    expect(
      services.listApiKeys(adminId).find((k) => k.id === created.id)?.use_count
    ).toBe(2);
    expect(() =>
      services.updateApiKey(adminId, created.id, { regenerate: true })
    ).toThrow(/禁用/);

    services.updateApiKey(adminId, created.id, { disabled: false });
    const regen = services.updateApiKey(adminId, created.id, {
      regenerate: true,
    });
    expect("rawKey" in regen && regen.rawKey.startsWith("bb_")).toBe(true);
    expect(resolveApiKeyIdentity(`Bearer ${created.rawKey}`)).toBeNull();
    if ("rawKey" in regen) {
      expect(resolveApiKeyIdentity(`Bearer ${regen.rawKey}`)?.name).toBe(
        "agent-renamed"
      );
    }

    services.deleteApiKey(adminId, created.id);
    expect(services.listApiKeys(adminId).find((k) => k.id === created.id)).toBe(
      undefined
    );
    if ("rawKey" in regen) {
      expect(resolveApiKeyIdentity(`Bearer ${regen.rawKey}`)).toBeNull();
    }
  });

  it("lets admin api keys optionally bind to projects", async () => {
    const services = await import("../src/lib/services");
    const { resolveApiKeyIdentity } = await import("../src/lib/auth");
    const {
      canAccessProject,
      listAccessibleProjectIds,
      isProjectAdmin,
    } = await import("../src/lib/permissions");
    const { getDb } = await import("../src/lib/db");

    const owner = await services.setupAdmin("admin-scope-keys", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: owner.id,
      role: "superadmin" as const,
      username: owner.username,
    };
    const p1 = services.createProject(adminId, { name: "Scoped-A" });
    const p2 = services.createProject(adminId, { name: "Scoped-B" });

    const openKey = services.createApiKey(adminId, {
      name: "fixer-all",
      role: "admin",
    });
    const openIdentity = resolveApiKeyIdentity(`Bearer ${openKey.rawKey}`)!;
    expect(openIdentity.projectIds).toEqual([]);
    expect(listAccessibleProjectIds(openIdentity)).toBe("all");
    expect(canAccessProject(openIdentity, p1.id)).toBe(true);
    expect(canAccessProject(openIdentity, p2.id)).toBe(true);
    expect(isProjectAdmin(openIdentity, p2.id)).toBe(true);

    const scoped = services.createApiKey(adminId, {
      name: "fixer-a",
      role: "admin",
      projectIds: [p1.id],
    });
    const bound = (
      getDb()
        .prepare(
          "SELECT project_id FROM api_key_projects WHERE api_key_id = ? ORDER BY project_id"
        )
        .all(scoped.id) as { project_id: number }[]
    ).map((r) => r.project_id);
    expect(bound).toEqual([p1.id]);

    const scopedIdentity = resolveApiKeyIdentity(`Bearer ${scoped.rawKey}`)!;
    expect(scopedIdentity.projectIds).toEqual([p1.id]);
    expect(listAccessibleProjectIds(scopedIdentity)).toEqual([p1.id]);
    expect(canAccessProject(scopedIdentity, p1.id)).toBe(true);
    expect(canAccessProject(scopedIdentity, p2.id)).toBe(false);
    expect(isProjectAdmin(scopedIdentity, p1.id)).toBe(true);
    expect(isProjectAdmin(scopedIdentity, p2.id)).toBe(false);
    expect(services.listProjects(scopedIdentity).map((p) => p.id)).toEqual([
      p1.id,
    ]);
    expect(() => services.getProject(scopedIdentity, p2.id)).toThrow(/无权/);

    services.updateApiKey(adminId, scoped.id, { projectIds: [p1.id, p2.id] });
    const widened = resolveApiKeyIdentity(`Bearer ${scoped.rawKey}`)!;
    expect(listAccessibleProjectIds(widened).slice().sort()).toEqual(
      [p1.id, p2.id].sort((a, b) => a - b)
    );

    services.updateApiKey(adminId, scoped.id, { projectIds: [] });
    const cleared = resolveApiKeyIdentity(`Bearer ${scoped.rawKey}`)!;
    expect(cleared.projectIds).toEqual([]);
    expect(listAccessibleProjectIds(cleared)).toBe("all");
  });

  it("supports user edit and delete with safety guards", async () => {
    const services = await import("../src/lib/services");
    const { getDb } = await import("../src/lib/db");

    const admin = await services.setupAdmin("admin-users", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "superadmin" as const,
      username: admin.username,
    };

    await expect(
      services.updateUser(adminId, admin.id, { role: "user" })
    ).rejects.toThrow(/最后一个超级管理员/);

    const user = await services.createUser(adminId, {
      username: "editable",
      password: "secret1",
      role: "user",
    });

    const updated = await services.updateUser(adminId, user.id, {
      username: "edited",
      role: "admin",
      password: "secret2",
    });
    expect(updated.username).toBe("edited");
    expect(updated.role).toBe("admin");
    await expect(services.login("edited", "secret2")).resolves.toMatchObject({
      username: "edited",
    });

    const demoted = await services.updateUser(adminId, user.id, {
      role: "user",
    });
    expect(demoted.role).toBe("user");

    expect(() => services.deleteUser(adminId, admin.id)).toThrow(
      /不能删除当前登录账号/
    );

    const project = services.createProject(adminId, { name: "Mem" });
    services.addMember(adminId, project.id, user.id);
    // 用管理员身份代建 key，再把 created_by 改成待删用户，验证删用户时清 key
    const key = services.createApiKey(adminId, {
      name: "victim-key",
      role: "user",
      projectIds: [project.id],
    });
    getDb()
      .prepare("UPDATE api_keys SET created_by_user_id = ? WHERE id = ?")
      .run(user.id, key.id);

    services.deleteUser(adminId, user.id);
    expect(services.listUsers(adminId).find((u) => u.id === user.id)).toBe(
      undefined
    );
    expect(
      getDb().prepare("SELECT id FROM api_keys WHERE id = ?").get(key.id)
    ).toBeUndefined();
    expect(
      getDb()
        .prepare(
          "SELECT 1 AS ok FROM project_members WHERE project_id = ? AND user_id = ?"
        )
        .get(project.id, user.id)
    ).toBeUndefined();

    const keyAdmin = services.createApiKey(adminId, {
      name: "admin-key",
      role: "admin",
      projectIds: [],
    });
    const keyIdentity = {
      kind: "api_key" as const,
      apiKeyId: keyAdmin.id,
      role: "admin" as const,
      name: keyAdmin.name,
      projectIds: [] as number[],
    };
    expect(() => services.deleteUser(keyIdentity, admin.id)).toThrow(
      /无权修改超级管理员/
    );
  });

  it("lets only a superadmin delete projects and appoint superadmins", async () => {
    const services = await import("../src/lib/services");
    const { getDb } = await import("../src/lib/db");
    const { uploadsRoot } = await import("../src/lib/paths");

    const owner = await services.setupAdmin("owner", "secret1");
    expect(owner.role).toBe("superadmin");
    const superId = {
      kind: "user" as const,
      userId: owner.id,
      role: "superadmin" as const,
      username: owner.username,
    };
    const staff = await services.createUser(superId, {
      username: "staff",
      password: "secret1",
      role: "admin",
    });
    const adminId = {
      kind: "user" as const,
      userId: staff.id,
      role: "admin" as const,
      username: staff.username,
    };

    await expect(
      services.createUser(adminId, {
        username: "second-owner",
        password: "secret1",
        role: "superadmin",
      })
    ).rejects.toThrow(/无权任命超级管理员/);
    await expect(
      services.updateUser(adminId, owner.id, { role: "admin" })
    ).rejects.toThrow(/无权修改超级管理员/);

    const project = services.createProject(adminId, { name: "待删除" });
    const bug = services.createBug(adminId, {
      projectId: project.id,
      title: "会一起删掉",
    });
    const rel = path.join("bug", String(bug.id), "note.txt");
    fs.mkdirSync(path.dirname(path.join(uploadsRoot(), rel)), {
      recursive: true,
    });
    fs.writeFileSync(path.join(uploadsRoot(), rel), "gone");
    getDb()
      .prepare(
        `INSERT INTO attachments (owner_type, owner_id, filename, mime, size, storage_path, created_at)
         VALUES ('bug', ?, 'note.txt', 'text/plain', 4, ?, ?)`
      )
      .run(bug.id, rel, new Date().toISOString());

    expect(() => services.deleteProject(adminId, project.id)).toThrow(
      /无权删除项目/
    );
    services.deleteProject(superId, project.id);
    expect(
      getDb().prepare("SELECT id FROM projects WHERE id = ?").get(project.id)
    ).toBeUndefined();
    expect(
      getDb().prepare("SELECT id FROM bugs WHERE id = ?").get(bug.id)
    ).toBeUndefined();
    expect(
      getDb().prepare("SELECT id FROM attachments WHERE owner_id = ?").get(bug.id)
    ).toBeUndefined();
    expect(fs.existsSync(path.join(uploadsRoot(), rel))).toBe(false);
    expect(() => services.deleteProject(superId, project.id)).toThrow(
      /项目不存在/
    );

    const kept = services.createProject(adminId, { name: "留下的项目" });
    const doomed = services.createBug(superId, {
      projectId: kept.id,
      title: "单独删掉",
    });
    const event = getDb()
      .prepare("SELECT id FROM bug_status_events WHERE bug_id = ?")
      .get(doomed.id) as { id: number };
    const bugRel = path.join("bug", String(doomed.id), "shot.txt");
    const eventRel = path.join("event", String(event.id), "note.txt");
    for (const rel of [bugRel, eventRel]) {
      fs.mkdirSync(path.dirname(path.join(uploadsRoot(), rel)), {
        recursive: true,
      });
      fs.writeFileSync(path.join(uploadsRoot(), rel), "gone");
    }
    const insertAttachment = getDb().prepare(
      `INSERT INTO attachments (owner_type, owner_id, filename, mime, size, storage_path, created_at)
       VALUES (?, ?, 'note.txt', 'text/plain', 4, ?, ?)`
    );
    const stamp = new Date().toISOString();
    insertAttachment.run("bug", doomed.id, bugRel, stamp);
    insertAttachment.run("status_event", event.id, eventRel, stamp);

    expect(() => services.deleteBug(adminId, doomed.id)).toThrow(/无权删除报障/);
    services.deleteBug(superId, doomed.id);
    expect(
      getDb().prepare("SELECT id FROM bugs WHERE id = ?").get(doomed.id)
    ).toBeUndefined();
    expect(
      getDb()
        .prepare("SELECT id FROM bug_status_events WHERE bug_id = ?")
        .get(doomed.id)
    ).toBeUndefined();
    expect(
      getDb()
        .prepare(
          "SELECT id FROM attachments WHERE owner_id IN (?, ?) AND owner_type IN ('bug', 'status_event')"
        )
        .get(doomed.id, event.id)
    ).toBeUndefined();
    expect(fs.existsSync(path.join(uploadsRoot(), bugRel))).toBe(false);
    expect(fs.existsSync(path.join(uploadsRoot(), eventRel))).toBe(false);
    expect(() => services.deleteBug(superId, doomed.id)).toThrow(/报障不存在/);

    getDb()
      .prepare("UPDATE users SET role = 'admin' WHERE id = ?")
      .run(owner.id);
    await services.updateUser(adminId, staff.id, { role: "user" });
    await expect(
      services.updateUser(adminId, owner.id, { role: "user" })
    ).rejects.toThrow(/最后一个管理员/);
  });

  it("promotes the earliest active admin when no superadmin exists", async () => {
    const Database = (await import("better-sqlite3")).default;
    const { dbPath } = await import("../src/lib/paths");
    fs.mkdirSync(path.dirname(dbPath()), { recursive: true });
    const raw = new Database(dbPath());
    raw.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user','admin')),
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const insert = raw.prepare(
      "INSERT INTO users (username, password_hash, role, active, created_at, updated_at) VALUES (?, 'x', 'admin', ?, 't', 't')"
    );
    insert.run("inactive-first", 0);
    insert.run("earliest-active", 1);
    insert.run("later-active", 1);
    raw.close();

    const { getDb } = await import("../src/lib/db");
    const rows = getDb()
      .prepare("SELECT username, role FROM users ORDER BY id")
      .all() as { username: string; role: string }[];
    expect(rows).toEqual([
      { username: "inactive-first", role: "admin" },
      { username: "earliest-active", role: "superadmin" },
      { username: "later-active", role: "admin" },
    ]);
  });

  it("lets a user change their own password", async () => {
    const services = await import("../src/lib/services");
    const user = await services.setupAdmin("self", "secret1");
    const identity = {
      kind: "user" as const,
      userId: user.id,
      role: "admin" as const,
      username: user.username,
    };

    await expect(
      services.changeOwnPassword(identity, {
        currentPassword: "wrong",
        newPassword: "secret2",
      })
    ).rejects.toThrow(/当前密码不正确/);

    await expect(
      services.changeOwnPassword(identity, {
        currentPassword: "secret1",
        newPassword: "123",
      })
    ).rejects.toThrow(/至少 6 位/);

    await expect(
      services.changeOwnPassword(identity, {
        currentPassword: "secret1",
        newPassword: "secret1",
      })
    ).rejects.toThrow(/不能与当前密码相同/);

    await services.changeOwnPassword(identity, {
      currentPassword: "secret1",
      newPassword: "secret2",
    });
    await expect(services.login("self", "secret1")).rejects.toThrow(/账号或密码错误/);
    await expect(services.login("self", "secret2")).resolves.toMatchObject({
      username: "self",
    });

    const key = services.createApiKey(identity, {
      name: "no-password",
      role: "admin",
      projectIds: [],
    });
    await expect(
      services.changeOwnPassword(
        {
          kind: "api_key",
          apiKeyId: key.id,
          role: "admin",
          name: key.name,
          projectIds: [],
        },
        { currentPassword: "secret2", newPassword: "secret3" }
      )
    ).rejects.toThrow(/无权修改密码/);
  });

  it("lists open bugs ahead of confirmed ones and sorts each column", async () => {
    const services = await import("../src/lib/services");
    const { getDb } = await import("../src/lib/db");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const zhang = await services.createUser(adminId, {
      username: "张三",
      password: "secret1",
      role: "user",
    });
    const li = await services.createUser(adminId, {
      username: "李四",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, { name: "Sort", description: "" });
    services.addMember(adminId, project.id, zhang.id);
    services.addMember(adminId, project.id, li.id);
    const zhangId = {
      kind: "user" as const,
      userId: zhang.id,
      role: "user" as const,
      username: zhang.username,
    };
    const liId = {
      kind: "user" as const,
      userId: li.id,
      role: "user" as const,
      username: li.username,
    };

    const older = services.createBug(zhangId, {
      projectId: project.id,
      title: "界面错位",
      priority: "p3",
    });
    const newest = services.createBug(liId, {
      projectId: project.id,
      title: "登录失败",
      priority: "p1",
    });
    const middle = services.createBug(zhangId, {
      projectId: project.id,
      title: "文案错误",
      priority: "p2",
    });
    const db = getDb();
    db.prepare("UPDATE bugs SET updated_at = ? WHERE id = ?").run(
      "2026-11-01T00:00:00.000Z",
      older.id
    );
    db.prepare("UPDATE bugs SET status = 'fixing', updated_at = ? WHERE id = ?").run(
      "2026-11-04T00:00:00.000Z",
      newest.id
    );
    db.prepare("UPDATE bugs SET status = 'confirmed', updated_at = ? WHERE id = ?").run(
      "2026-11-02T00:00:00.000Z",
      middle.id
    );
    const acknowledged = services.createBug(liId, {
      projectId: project.id,
      title: "已认可项",
      priority: "p2",
    });
    const invalid = services.createBug(zhangId, {
      projectId: project.id,
      title: "不属实项",
      priority: "p2",
    });
    const ready = services.createBug(liId, {
      projectId: project.id,
      title: "待发布项",
      priority: "p2",
    });
    db.prepare("UPDATE bugs SET status = 'acknowledged', updated_at = ? WHERE id = ?").run(
      "2026-11-05T12:00:00.000Z",
      acknowledged.id
    );
    db.prepare("UPDATE bugs SET status = 'invalid', updated_at = ? WHERE id = ?").run(
      "2026-11-05T11:00:00.000Z",
      invalid.id
    );
    db.prepare("UPDATE bugs SET status = 'ready_to_release', updated_at = ? WHERE id = ?").run(
      "2026-11-03T00:00:00.000Z",
      ready.id
    );

    const titles = (rows: { title: string }[]) => rows.map((b) => b.title);

    expect(titles(services.listBugs(adminId, project.id))).toEqual([
      "登录失败",
      "待发布项",
      "界面错位",
      "已认可项",
      "不属实项",
      "文案错误",
    ]);
    expect(services.listBugs(adminId, project.id)[0].reporter_label).toBe("李四");
    expect(
      titles(services.listBugs(adminId, project.id, { reporter: `user:${li.id}` }))
    ).toEqual(["登录失败", "待发布项", "已认可项"]);
    expect(
      services.listProjectReporters(adminId, project.id).map((row) => row.reporter_label)
    ).toEqual(["张三", "李四"]);
    // 无效 sort 键走 resolveBugSort 默认「更新」降序，仍先未结案。
    expect(titles(services.listBugs(adminId, project.id, { sort: "nope" }))).toEqual([
      "登录失败",
      "待发布项",
      "界面错位",
      "已认可项",
      "不属实项",
      "文案错误",
    ]);
    expect(
      titles(services.listBugs(adminId, project.id, { sort: "updated", dir: "desc" }))
    ).toEqual(["登录失败", "待发布项", "界面错位", "已认可项", "不属实项", "文案错误"]);
    expect(
      titles(services.listBugs(adminId, project.id, { sort: "updated", dir: "asc" }))
    ).toEqual(["界面错位", "待发布项", "登录失败", "文案错误", "不属实项", "已认可项"]);
    expect(
      titles(services.listBugs(adminId, project.id, { sort: "priority", dir: "asc" }))
    ).toEqual(["登录失败", "待发布项", "界面错位", "文案错误", "已认可项", "不属实项"]);
    expect(
      titles(services.listBugs(adminId, project.id, { sort: "title", dir: "asc" }))
    ).toEqual(["待发布项", "界面错位", "登录失败", "不属实项", "已认可项", "文案错误"]);
    expect(
      titles(services.listBugs(adminId, project.id, { sort: "reporter", dir: "asc" }))
    ).toEqual(["界面错位", "登录失败", "待发布项", "文案错误", "不属实项", "已认可项"]);
    expect(
      titles(services.listBugs(adminId, project.id, { sort: "status", dir: "asc" }))
    ).toEqual(["界面错位", "登录失败", "待发布项", "文案错误", "已认可项", "不属实项"]);
  });

  it("aggregates each reporter by project and current outcome", async () => {
    const services = await import("../src/lib/services");
    const { getDb } = await import("../src/lib/db");
    const admin = await services.setupAdmin("admin-stats", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const qa = await services.createUser(adminId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    const quiet = await services.createUser(adminId, {
      username: "quiet",
      password: "secret1",
      role: "user",
    });
    const appA = services.createProject(adminId, { name: "门户", description: "" });
    const appB = services.createProject(adminId, { name: "记账", description: "" });
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };
    services.addMember(adminId, appA.id, qa.id);
    services.addMember(adminId, appB.id, qa.id);
    services.addMember(adminId, appA.id, adminId.userId, "admin");
    services.addMember(adminId, appB.id, adminId.userId, "admin");

    const confirmed = services.createBug(qaId, {
      projectId: appA.id,
      title: "登录失败",
    });
    services.transitionBug(adminId, confirmed.id, "start_fix");
    services.transitionBug(adminId, confirmed.id, "submit_fix", "已修");
    services.transitionBug(adminId, confirmed.id, "release_fixes");
    services.transitionBug(qaId, confirmed.id, "confirm_fix");

    const rejected = services.createBug(qaId, {
      projectId: appA.id,
      title: "不是问题",
    });
    services.transitionBug(adminId, rejected.id, "mark_invalid", "无法复现");

    const fixingThenInvalid = services.createBug(qaId, {
      projectId: appA.id,
      title: "后来不属实",
    });
    services.transitionBug(adminId, fixingThenInvalid.id, "start_fix");
    services.transitionBug(adminId, fixingThenInvalid.id, "mark_invalid", "环境问题");

    const fixing = services.createBug(qaId, {
      projectId: appA.id,
      title: "还在修",
    });
    services.transitionBug(adminId, fixing.id, "start_fix");

    const pending = services.createBug(qaId, {
      projectId: appB.id,
      title: "还没看",
    });

    const old = services.createBug(qaId, {
      projectId: appA.id,
      title: "旧单",
    });
    const oldAt = new Date();
    oldAt.setUTCDate(oldAt.getUTCDate() - 40);
    getDb()
      .prepare("UPDATE bugs SET created_at = ? WHERE id = ?")
      .run(oldAt.toISOString(), old.id);

    const key = services.createApiKey(adminId, {
      name: "agent-qa",
      role: "user",
      projectIds: [appB.id],
    });
    const keyId = {
      kind: "api_key" as const,
      apiKeyId: key.id,
      role: "user" as const,
      name: "agent-qa",
      projectIds: [appB.id],
    };
    const waiting = services.createBug(keyId, {
      projectId: appB.id,
      title: "接口超时",
    });
    services.transitionBug(adminId, waiting.id, "start_fix");
    services.transitionBug(adminId, waiting.id, "submit_fix", "已加重试");

    const member = {
      kind: "user" as const,
      userId: quiet.id,
      role: "user" as const,
      username: quiet.username,
    };
    expect(() => services.reporterAnalytics(member, "all")).toThrow(/需要管理员/);

    const all = services.reporterAnalytics(adminId, "all");
    const qaRow = all.reporters.find((row) => row.reporterId === qa.id && row.reporterType === "user");
    const keyRow = all.reporters.find(
      (row) => row.reporterId === key.id && row.reporterType === "api_key"
    );
    const quietRow = all.reporters.find((row) => row.reporterId === quiet.id);
    expect(qaRow).toMatchObject({
      name: "qa",
      total: 6,
      adopted: 2,
      confirmed: 1,
      invalid: 2,
      fixing: 1,
      pending: 2,
      ready_to_release: 0,
      awaiting_confirm: 0,
    });
    expect(qaRow?.projects.map((project) => [project.projectName, project.total, project.adopted])).toEqual([
      ["门户", 5, 2],
      ["记账", 1, 0],
    ]);
    expect(keyRow).toMatchObject({
      name: "agent-qa",
      total: 1,
      adopted: 1,
      confirmed: 0,
      ready_to_release: 1,
      awaiting_confirm: 0,
    });
    expect(keyRow?.projects).toMatchObject([{ projectName: "记账", total: 1, adopted: 1 }]);
    expect(quietRow).toMatchObject({ total: 0, projects: [] });
    expect(all.totals).toMatchObject({
      total: 7,
      adopted: 3,
      confirmed: 1,
      invalid: 2,
      ready_to_release: 1,
      submitters: 2,
    });
    expect(pending.status).toBe("pending");

    const recent = services.reporterAnalytics(adminId, 30);
    const recentQa = recent.reporters.find((row) => row.reporterId === qa.id);
    expect(recentQa).toMatchObject({ total: 5, pending: 1 });
    expect(recent.totals.total).toBe(6);
    expect(recent.trend.grain).toBe("day");
    expect(recent.trend.points).toHaveLength(30);
    expect(recent.trend.points.reduce((sum, point) => sum + point.count, 0)).toBe(6);
    expect(all.trend.grain).toBe("day");
    expect(all.trend.points.reduce((sum, point) => sum + point.count, 0)).toBe(7);

    services.deleteUser(adminId, qa.id);
    const afterDelete = services.reporterAnalytics(adminId, "all");
    expect(
      afterDelete.reporters.find((row) => row.reporterType === "user" && row.reporterId === qa.id)
    ).toMatchObject({
      name: `已删除用户 #${qa.id}`,
      presence: "missing",
      total: 6,
      confirmed: 1,
    });
  });

  it("gives every bug a unique public id and a handler after someone takes it", async () => {
    const services = await import("../src/lib/services");
    const { shanghaiYymmdd } = await import("../src/lib/time");
    const admin = await services.setupAdmin("admin-ids", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const qa = await services.createUser(adminId, {
      username: "qa-ids",
      password: "secret1",
      role: "user",
    });
    const soc = services.createProject(adminId, { name: "安全运营", code: "SOC" });
    const other = services.createProject(adminId, { name: "资产", code: "ZC" });
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };
    services.addMember(adminId, soc.id, qa.id);
    services.addMember(adminId, soc.id, adminId.userId, "admin");

    const first = services.createBug(qaId, { projectId: soc.id, title: "登录失败" });
    const second = services.createBug(qaId, { projectId: soc.id, title: "列表错位" });
    const elsewhere = services.createBug(adminId, { projectId: other.id, title: "拓扑难看" });
    const day = shanghaiYymmdd(new Date());

    expect(first.public_id).toBe(`SOC${day}001`);
    expect(second.public_id).toBe(`SOC${day}002`);
    expect(elsewhere.public_id).toBe(`ZC${day}001`);
    expect(new Set([first.public_id, second.public_id, elsewhere.public_id]).size).toBe(3);

    expect(
      services.listBugs(adminId, soc.id).find((bug) => bug.id === first.id)?.handler_label
    ).toBeNull();

    services.transitionBug(adminId, first.id, "start_fix");
    expect(
      services.listBugs(adminId, soc.id).find((bug) => bug.id === first.id)?.handler_label
    ).toBe("admin-ids");

    services.transitionBug(adminId, first.id, "submit_fix", "已改");
    services.transitionBug(adminId, first.id, "release_fixes");
    services.transitionBug(qaId, first.id, "confirm_fix");
    expect(services.getBugHandlerLabel(services.getBug(adminId, first.id))).toBe("admin-ids");

    services.transitionBug(adminId, second.id, "mark_invalid", "不是缺陷");
    expect(
      services.listBugs(adminId, soc.id).find((bug) => bug.id === second.id)?.handler_label
    ).toBe("admin-ids");

    const found = services.listBugs(adminId, soc.id, { q: second.public_id });
    expect(found.map((bug) => bug.id)).toEqual([second.id]);

    expect(() => services.createProject(adminId, { name: "另一个", code: "SO" })).toThrow(
      /前缀/
    );
    const renamed = services.updateProject(adminId, soc.id, {
      name: "安全运营",
      code: "SEC",
    });
    expect(renamed.code).toBe("SEC");
    expect(services.getBug(adminId, first.id).public_id).toBe(first.public_id);
    const after = services.createBug(qaId, { projectId: soc.id, title: "新单" });
    expect(after.public_id).toBe(`SEC${day}001`);
  });

  it("keeps the fixer as handler when an api key publishes", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-handler", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const qa = await services.createUser(adminId, {
      username: "qa-handler",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, { name: "柜台", code: "SOC" });
    services.addMember(adminId, project.id, qa.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };
    const key = services.createApiKey(adminId, { name: "release-bot", role: "admin" });
    const keyId = {
      kind: "api_key" as const,
      apiKeyId: key.id,
      role: "admin" as const,
      name: "release-bot",
      projectIds: [] as number[],
    };
    const bug = services.createBug(qaId, { projectId: project.id, title: "按钮没反应" });
    services.transitionBug(adminId, bug.id, "start_fix");
    services.transitionBug(adminId, bug.id, "submit_fix", "已改");
    services.transitionBug(keyId, bug.id, "release_fixes");

    expect(services.getBug(adminId, bug.id).status).toBe("awaiting_confirm");
    expect(services.getBugHandlerLabel(services.getBug(adminId, bug.id))).toBe("admin-handler");
    expect(
      services.listBugs(adminId, project.id).find((row) => row.id === bug.id)?.handler_label
    ).toBe("admin-handler");
  });

  it("lists product confirmation from the latest product-manager decision", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-product-col", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const qa = await services.createUser(adminId, {
      username: "qa-product-col",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, { name: "产品列", code: "PRC" });
    services.addMember(adminId, project.id, qa.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };

    const plain = services.createBug(qaId, { projectId: project.id, title: "普通故障" });
    const waiting = services.createBug(qaId, { projectId: project.id, title: "等产品" });
    const accepted = services.createBug(qaId, { projectId: project.id, title: "可以做的" });
    const declined = services.createBug(qaId, { projectId: project.id, title: "不做的" });

    services.transitionBug(adminId, waiting.id, "request_product", "现在没有这个能力");
    services.transitionBug(adminId, accepted.id, "request_product", "现在没有这个能力");
    services.transitionBug(adminId, accepted.id, "accept_product");
    services.transitionBug(adminId, declined.id, "request_product", "现在没有这个能力");
    services.transitionBug(adminId, declined.id, "decline_product", "这次不做");

    const byId = new Map(
      services.listBugs(adminId, project.id).map((row) => [row.id, row.product_review_label])
    );
    expect(byId.get(plain.id)).toBeNull();
    expect(byId.get(waiting.id)).toBe("待确认");
    expect(byId.get(accepted.id)).toBe("可以做");
    expect(byId.get(declined.id)).toBe("不做");

    const sorted = services.listBugs(adminId, project.id, {
      sort: "product_review",
      dir: "asc",
    });
    // 未结案在前：待确认 / 可以做 / 无标记；结案的「不做」在后。
    expect(sorted.map((row) => row.product_review_label)).toEqual([
      "待确认",
      "可以做",
      null,
      "不做",
    ]);
  });

  it("counts pending work for admins and own confirmations for reporters", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-counts", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const qa = await services.createUser(adminId, {
      username: "qa-counts",
      password: "secret1",
      role: "user",
    });
    const other = await services.createUser(adminId, {
      username: "other-counts",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "计数",
      description: "",
    });
    services.addMember(adminId, project.id, qa.id);
    services.addMember(adminId, project.id, other.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };
    const otherId = {
      kind: "user" as const,
      userId: other.id,
      role: "user" as const,
      username: other.username,
    };

    services.createBug(qaId, { projectId: project.id, title: "新提交" });
    const returned = services.createBug(qaId, {
      projectId: project.id,
      title: "打回后继续处理",
    });
    services.transitionBug(adminId, returned.id, "start_fix");
    services.transitionBug(adminId, returned.id, "submit_fix", "先改了一版");
    services.transitionBug(adminId, returned.id, "release_fixes");
    services.transitionBug(qaId, returned.id, "reject_fix", "还有一处没好");

    const fixing = services.createBug(otherId, {
      projectId: project.id,
      title: "已经接单",
    });
    services.transitionBug(adminId, fixing.id, "start_fix");

    const qaConfirm = services.createBug(qaId, {
      projectId: project.id,
      title: "等 QA 确认",
    });
    services.transitionBug(adminId, qaConfirm.id, "start_fix");
    services.transitionBug(adminId, qaConfirm.id, "submit_fix", "已改");
    services.transitionBug(adminId, qaConfirm.id, "release_fixes");

    const otherConfirm = services.createBug(otherId, {
      projectId: project.id,
      title: "等另一人确认",
    });
    services.transitionBug(adminId, otherConfirm.id, "start_fix");
    services.transitionBug(adminId, otherConfirm.id, "submit_fix", "已改");
    services.transitionBug(adminId, otherConfirm.id, "release_fixes");

    const done = services.createBug(qaId, { projectId: project.id, title: "已确认" });
    services.transitionBug(adminId, done.id, "start_fix");
    services.transitionBug(adminId, done.id, "submit_fix", "已改");
    services.transitionBug(adminId, done.id, "release_fixes");
    services.transitionBug(qaId, done.id, "confirm_fix");

    const key = services.createApiKey(adminId, {
      name: "qa-key",
      role: "user",
      projectIds: [project.id],
    });
    const keyId = {
      kind: "api_key" as const,
      apiKeyId: key.id,
      role: "user" as const,
      name: "qa-key",
      projectIds: [project.id],
    };
    const keyConfirm = services.createBug(keyId, {
      projectId: project.id,
      title: "等 Key 确认",
    });
    services.transitionBug(adminId, keyConfirm.id, "start_fix");
    services.transitionBug(adminId, keyConfirm.id, "submit_fix", "已改");
    services.transitionBug(adminId, keyConfirm.id, "release_fixes");

    const needsInfo = services.createBug(qaId, {
      projectId: project.id,
      title: "缺崩溃记录",
    });
    services.transitionBug(
      adminId,
      needsInfo.id,
      "request_info",
      "只在这一台手机上闪退，还缺崩溃记录"
    );
    expect(services.getBug(adminId, needsInfo.id).status).toBe("needs_info");
    services.transitionBug(qaId, needsInfo.id, "provide_info", "补上了崩溃记录");
    expect(services.getBug(adminId, needsInfo.id).status).toBe("pending");
    services.transitionBug(
      adminId,
      needsInfo.id,
      "request_info",
      "记录对不上这台手机，还要同型号再试一次"
    );

    const held = services.createBug(qaId, {
      projectId: project.id,
      title: "修好还没发布",
    });
    services.transitionBug(adminId, held.id, "start_fix");
    services.transitionBug(adminId, held.id, "submit_fix", "已经 push");
    expect(services.getBug(adminId, held.id).status).toBe("ready_to_release");

    expect(services.openBugCountsByProject(adminId)[project.id]).toEqual({
      pending: 2,
      awaitingConfirm: 3,
      needsInfo: 1,
      readyToRelease: 1,
      open: 8,
    });
    expect(services.openBugCountsByProject(qaId)[project.id]).toEqual({
      pending: 2,
      awaitingConfirm: 1,
      needsInfo: 1,
      readyToRelease: 0,
      open: 8,
    });
    expect(services.openBugCountsByProject(otherId)[project.id]).toEqual({
      pending: 2,
      awaitingConfirm: 1,
      needsInfo: 0,
      readyToRelease: 0,
      open: 8,
    });
    expect(services.openBugCountsByProject(keyId)[project.id]).toEqual({
      pending: 2,
      awaitingConfirm: 1,
      needsInfo: 0,
      readyToRelease: 0,
      open: 8,
    });
  });

  it("lists only the work waiting on this account, grouped by project", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin-inbox", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const qa = await services.createUser(adminId, {
      username: "qa-inbox",
      password: "secret1",
      role: "user",
    });
    const other = await services.createUser(adminId, {
      username: "other-inbox",
      password: "secret1",
      role: "user",
    });
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };
    const otherId = {
      kind: "user" as const,
      userId: other.id,
      role: "user" as const,
      username: other.username,
    };
    const alpha = services.createProject(adminId, { name: "甲项目", description: "" });
    const beta = services.createProject(adminId, { name: "乙项目", description: "" });
    services.createProject(adminId, { name: "空项目", description: "" });
    services.addMember(adminId, alpha.id, qa.id);
    services.addMember(adminId, alpha.id, other.id);
    services.addMember(adminId, alpha.id, adminId.userId, "admin");
    services.addMember(adminId, beta.id, adminId.userId, "admin");

    const waiting = services.createBug(qaId, {
      projectId: alpha.id,
      title: "等我确认",
      priority: "p2",
    });
    services.transitionBug(adminId, waiting.id, "start_fix");
    services.transitionBug(adminId, waiting.id, "submit_fix", "已经修好");
    services.transitionBug(adminId, waiting.id, "release_fixes");

    const rejected = services.createBug(qaId, {
      projectId: alpha.id,
      title: "等我决定",
      priority: "p1",
    });
    services.transitionBug(adminId, rejected.id, "mark_invalid", "和报障对不上");

    const supplement = services.createBug(qaId, {
      projectId: alpha.id,
      title: "等我补充",
    });
    services.transitionBug(adminId, supplement.id, "request_info", "还缺崩溃记录");

    const accepted = services.createBug(qaId, {
      projectId: alpha.id,
      title: "我已认可",
    });
    services.transitionBug(adminId, accepted.id, "mark_invalid", "这是现有做法");
    services.transitionBug(qaId, accepted.id, "accept_invalid");
    expect(services.getBug(qaId, accepted.id).status).toBe("acknowledged");

    const theirs = services.createBug(otherId, {
      projectId: alpha.id,
      title: "别人的待确认",
    });
    services.transitionBug(adminId, theirs.id, "start_fix");
    services.transitionBug(adminId, theirs.id, "submit_fix", "请对方确认");
    services.transitionBug(adminId, theirs.id, "release_fixes");

    const mine = services.createBug(adminId, {
      projectId: alpha.id,
      title: "我提的不属实",
    });
    services.transitionBug(adminId, mine.id, "mark_invalid", "先标上");

    const started = services.createBug(otherId, {
      projectId: alpha.id,
      title: "我接了一半",
    });
    services.transitionBug(adminId, started.id, "start_fix");

    const key = services.createApiKey(adminId, {
      name: "fixer-inbox",
      role: "admin",
      projectIds: [],
    });
    const keyId = {
      kind: "api_key" as const,
      apiKeyId: key.id,
      role: "admin" as const,
      name: "fixer-inbox",
      projectIds: [] as number[],
    };
    const agentFix = services.createBug(otherId, {
      projectId: alpha.id,
      title: "Key 接的",
    });
    services.transitionBug(keyId, agentFix.id, "start_fix");

    const unreleased = services.createBug(qaId, {
      projectId: alpha.id,
      title: "还没发布",
    });
    services.transitionBug(adminId, unreleased.id, "start_fix");
    services.transitionBug(adminId, unreleased.id, "submit_fix", "已 push，等今晚发布");
    expect(services.getBug(qaId, unreleased.id).status).toBe("ready_to_release");

    for (let i = 0; i < 9; i += 1) {
      services.createBug(adminId, { projectId: beta.id, title: `待处理 ${i}` });
    }

    const qaInbox = services.listInbox(qaId);
    expect(qaInbox.total).toBe(3);
    expect(qaInbox.groups.map((group) => group.projectName)).toEqual(["甲项目"]);
    expect(qaInbox.groups[0].items.map((item) => item.title)).not.toContain("还没发布");
    expect(qaInbox.groups[0].counts.find((count) => count.kind === "ready_to_release")).toBeUndefined();
    expect(qaInbox.groups[0].items.map((item) => item.status)).toEqual([
      "awaiting_confirm",
      "invalid",
      "needs_info",
    ]);
    expect(qaInbox.groups[0].items.map((item) => [item.status, item.priority])).toEqual([
      ["awaiting_confirm", "p2"],
      ["invalid", "p1"],
      ["needs_info", "p2"],
    ]);

    const adminInbox = services.listInbox(adminId);
    expect(adminInbox.groups.map((group) => group.projectName)).toEqual(["乙项目", "甲项目"]);
    const betaGroup = adminInbox.groups[0];
    expect(betaGroup.items.filter((item) => item.status === "pending")).toHaveLength(8);
    expect(betaGroup.pendingOverflow).toBe(1);
    expect(betaGroup.counts.find((count) => count.kind === "pending")?.count).toBe(9);
    const alphaGroup = adminInbox.groups[1];
    expect(alphaGroup.items.map((item) => item.title).sort()).toEqual([
      "我接了一半",
      "我提的不属实",
      "还没发布",
    ]);
    expect(alphaGroup.counts.find((count) => count.kind === "ready_to_release")).toMatchObject({
      label: "待发布",
      count: 1,
    });
    expect(alphaGroup.items.find((item) => item.title === "还没发布")?.hint).toBe(
      "纳入本次发布"
    );
    expect(alphaGroup.items.find((item) => item.title === "我接了一半")?.hint).toBe(
      "提交修复说明"
    );
    expect(adminInbox.total).toBe(12);

    const actionInbox = services.listActionInbox(adminId);
    expect(actionInbox.total).toBe(11);
    expect(
      actionInbox.groups.some((group) =>
        group.items.some((item) => item.title === "还没发布")
      )
    ).toBe(false);
    expect(
      actionInbox.groups
        .flatMap((group) => group.counts)
        .some((count) => count.kind === "ready_to_release")
    ).toBe(false);
    expect(
      actionInbox.groups.some((group) =>
        group.items.some((item) => item.title === "我接了一半")
      )
    ).toBe(true);

    const stats = services.reporterAnalytics(adminId, "all");
    const qaRow = stats.reporters.find((row) => row.reporterId === qa.id);
    expect(qaRow).toMatchObject({
      acknowledged: 1,
      confirmed: 0,
      ready_to_release: 1,
      adopted: 2,
    });
    expect(stats.totals.confirmed).toBe(0);
    expect(stats.totals.acknowledged).toBe(1);
    expect(stats.totals.ready_to_release).toBe(1);
    expect(stats.totals.adopted).toBe(5);
  });

  it("keeps project bug powers on the membership role, separate from the account role", async () => {
    const services = await import("../src/lib/services");
    const owner = await services.setupAdmin("owner-roles", "secret1");
    const ownerId = {
      kind: "user" as const,
      userId: owner.id,
      role: "superadmin" as const,
      username: owner.username,
    };
    const staff = await services.createUser(ownerId, {
      username: "staff-roles",
      password: "secret1",
      role: "admin",
    });
    const qa = await services.createUser(ownerId, {
      username: "qa-roles",
      password: "secret1",
      role: "user",
    });
    const staffId = {
      kind: "user" as const,
      userId: staff.id,
      role: "admin" as const,
      username: staff.username,
    };
    const qaId = {
      kind: "user" as const,
      userId: qa.id,
      role: "user" as const,
      username: qa.username,
    };
    const project = services.createProject(ownerId, { name: "角色", description: "" });
    const other = services.createProject(ownerId, { name: "另一个角色", description: "" });

    services.addMember(ownerId, project.id, staff.id);
    services.addMember(ownerId, project.id, qa.id, "admin");
    expect(services.listMembers(ownerId, project.id)).toEqual([
      expect.objectContaining({ id: qa.id, username: "qa-roles", role: "admin" }),
      expect.objectContaining({ id: staff.id, username: "staff-roles", role: "user" }),
    ]);

    const bug = services.createBug(qaId, {
      projectId: project.id,
      title: "按钮没反应",
    });
    expect(() => services.transitionBug(staffId, bug.id, "start_fix")).toThrow(/需要管理员/);
    expect(() =>
      services.updateBugPriority(staffId, bug.id, "p1")
    ).toThrow(/需要管理员/);
    services.transitionBug(qaId, bug.id, "start_fix");
    expect(services.getBug(qaId, bug.id).status).toBe("fixing");
    expect(() => services.listMembers(qaId, project.id)).toThrow(/需要管理员/);
    expect(() =>
      services.updateMemberRole(qaId, project.id, staff.id, "admin")
    ).toThrow(/需要管理员/);

    services.updateMemberRole(staffId, project.id, staff.id, "admin");
    expect(
      services.listMembers(ownerId, project.id).find((member) => member.id === staff.id)?.role
    ).toBe("admin");
    services.transitionBug(staffId, bug.id, "submit_fix", "点按后会有反馈");
    services.updateBugPriority(staffId, bug.id, "p1");
    expect(services.getBug(staffId, bug.id).priority).toBe("p1");

    const elsewhere = services.createBug(ownerId, {
      projectId: other.id,
      title: "另一项目的单",
    });
    expect(() => services.transitionBug(staffId, elsewhere.id, "start_fix")).toThrow(
      /需要管理员/
    );
    services.addMember(ownerId, other.id, staff.id, "user");
    expect(() => services.transitionBug(staffId, elsewhere.id, "mark_invalid", "对不上")).toThrow(
      /需要管理员/
    );

    const pending = services.createBug(qaId, { projectId: project.id, title: "还没人接" });
    expect(services.listInbox(staffId).groups.map((group) => group.projectName)).toEqual([
      "角色",
    ]);
    expect(services.listInbox(ownerId).total).toBe(0);
    expect(services.openBugCountsByProject(ownerId)[project.id]).toMatchObject({
      pending: 1,
      readyToRelease: 1,
    });
    expect(services.openBugCountsByProject(staffId)[project.id].readyToRelease).toBe(1);
    expect(services.openBugCountsByProject(qaId)[project.id].readyToRelease).toBe(1);
    expect(pending.status).toBe("pending");

    const key = services.createApiKey(ownerId, {
      name: "fixer-roles",
      role: "admin",
    });
    services.transitionBug(
      {
        kind: "api_key",
        apiKeyId: key.id,
        role: "admin",
        name: "fixer-roles",
        projectIds: [],
      },
      elsewhere.id,
      "start_fix"
    );
    expect(services.getBug(ownerId, elsewhere.id).status).toBe("fixing");

    services.deleteBug(ownerId, bug.id);
    expect(() => services.getBug(ownerId, bug.id)).toThrow(/不存在/);
    expect(() => services.addMember(ownerId, project.id, qa.id, "superadmin")).toThrow(
      /项目角色无效/
    );
    expect(() => services.updateMemberRole(ownerId, project.id, owner.id, "admin")).toThrow(
      /不是项目成员/
    );
  });

  it("lets reporter supplement while pending and admin anytime", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "Supplement",
      description: "",
    });
    services.addMember(adminId, project.id, user.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };

    const bug = services.createBug(qaId, {
      projectId: project.id,
      title: "描述不清",
      body: "点了没反应",
    });
    expect(services.canAddSupplement(qaId, bug)).toBe(true);
    const { eventId } = services.addBugSupplement(qaId, bug.id, "其实是点保存没反应");
    const events = services.getBugEvents(qaId, bug.id);
    const supplement = events.find((e) => e.id === eventId);
    expect(supplement?.kind).toBe("supplement");
    expect(supplement?.note).toBe("其实是点保存没反应");
    expect(services.getBug(qaId, bug.id).status).toBe("pending");

    services.transitionBug(adminId, bug.id, "start_fix");
    expect(services.canAddSupplement(qaId, services.getBug(qaId, bug.id))).toBe(false);
    expect(() => services.addBugSupplement(qaId, bug.id, "接单后还想补")).toThrow(/待处理/);

    expect(services.canAddSupplement(adminId, services.getBug(adminId, bug.id))).toBe(true);
    services.addBugSupplement(adminId, bug.id, "后台看是接口超时");
    const after = services.getBugEvents(adminId, bug.id);
    expect(after.filter((e) => e.kind === "supplement")).toHaveLength(2);
    expect(services.getBug(adminId, bug.id).status).toBe("fixing");

    const stats = services.projectStats(adminId, project.id, 7);
    const todayInflow = stats.inflow[stats.inflow.length - 1];
    expect(todayInflow.fixing).toBe(1);
  });

  it("lets the reporter supplement while the product manager is deciding", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "Product note",
      description: "",
    });
    services.addMember(adminId, project.id, user.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };

    const bug = services.createBug(qaId, {
      projectId: project.id,
      title: "导出时带上当前筛选",
      body: "现在导出是全部行",
    });
    services.transitionBug(adminId, bug.id, "request_product", "现在没有按筛选导出");
    const waiting = services.getBug(qaId, bug.id);
    expect(waiting.status).toBe("needs_product");
    expect(services.canAddSupplement(qaId, waiting)).toBe(true);

    const { eventId } = services.addBugSupplement(
      qaId,
      bug.id,
      "希望导出的是当前筛选结果，方便对账"
    );
    const updated = services.getBug(qaId, bug.id);
    expect(updated.status).toBe("needs_product");
    const supplement = services.getBugEvents(qaId, bug.id).find((e) => e.id === eventId);
    expect(supplement?.kind).toBe("supplement");
    expect(supplement?.from_status).toBe("needs_product");
    expect(supplement?.to_status).toBe("needs_product");
    expect(supplement?.note).toBe("希望导出的是当前筛选结果，方便对账");
    expect(services.getBugHandlerLabel(updated)).toBe(admin.username);
    expect(
      services.listBugs(adminId, project.id).find((row) => row.id === bug.id)?.handler_label
    ).toBe(admin.username);

    services.transitionBug(adminId, bug.id, "accept_product");
    expect(services.canAddSupplement(qaId, services.getBug(qaId, bug.id))).toBe(false);

    const missing = services.createBug(qaId, {
      projectId: project.id,
      title: "保存没有记录",
      body: "点了保存",
    });
    services.transitionBug(adminId, missing.id, "request_info", "还缺操作账号");
    expect(services.canAddSupplement(qaId, services.getBug(qaId, missing.id))).toBe(false);
    expect(() => services.addBugSupplement(qaId, missing.id, "账号是 qa")).toThrow(
      /待处理或待产品经理确认/
    );
  });

  it("lets product managers ask for info and returns there after the reporter replies", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const user = await services.createUser(adminId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    const project = services.createProject(adminId, {
      name: "Ask reporter",
      description: "",
      product_manager: "周产品",
    });
    services.addMember(adminId, project.id, user.id);
    services.addMember(adminId, project.id, adminId.userId, "admin");
    const qaId = {
      kind: "user" as const,
      userId: user.id,
      role: "user" as const,
      username: user.username,
    };

    const productAsk = services.createBug(qaId, {
      projectId: project.id,
      title: "要加导出筛选",
      body: "导出只要当前筛选",
    });
    services.transitionBug(adminId, productAsk.id, "request_product", "现在没有");
    expect(services.bugActions(adminId, services.getBug(adminId, productAsk.id))).toContain(
      "request_info"
    );
    services.transitionBug(adminId, productAsk.id, "request_info", "还缺期望导出长什么样的截图");
    expect(services.getBug(adminId, productAsk.id).status).toBe("needs_info");
    const inbox = services.listInbox(qaId);
    expect(inbox.groups.some((group) => group.items.some((item) => item.id === productAsk.id))).toBe(
      true
    );
    services.transitionBug(qaId, productAsk.id, "provide_info", "补上了期望截图");
    expect(services.getBug(adminId, productAsk.id).status).toBe("needs_product");

    services.transitionBug(adminId, productAsk.id, "accept_product", "先做选填说明");
    const accepted = services.getBugEvents(adminId, productAsk.id).at(-1);
    expect(accepted?.note).toBe("先做选填说明");
    expect(services.getBug(adminId, productAsk.id).status).toBe("fixing");
  });
});
