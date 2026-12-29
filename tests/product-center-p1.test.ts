import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Identity } from "../src/lib/types";

const tmpRoot = path.join(os.tmpdir(), `bugboard-product-p1-${process.pid}`);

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

async function openDb() {
  const { getDb } = await import("../src/lib/db");
  return getDb();
}

function insertLegacyProject(
  db: Awaited<ReturnType<typeof openDb>>,
  input: {
    name: string;
    code: string;
    devUrl?: string;
    testUrl?: string;
    prodUrl?: string;
    verifyEnv?: string;
  }
) {
  const t = "2026-11-01T00:00:00.000Z";
  return Number(
    db
      .prepare(
        `INSERT INTO projects (
           name, slug, code, dev_url, test_url, prod_url, verify_env, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name,
        input.code.toLowerCase(),
        input.code,
        input.devUrl || "",
        input.testUrl || "",
        input.prodUrl || "",
        input.verifyEnv || "",
        t,
        t
      ).lastInsertRowid
  );
}

function insertHandbook(
  db: Awaited<ReturnType<typeof openDb>>,
  projectId: number,
  fields: { usage?: string; boundaries?: string; release_notes?: string }
) {
  db.prepare(
    `INSERT INTO project_handbooks (project_id, usage, boundaries, release_notes, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    projectId,
    fields.usage || "",
    fields.boundaries || "",
    fields.release_notes || "",
    "2026-11-01T00:00:00.000Z"
  );
}

async function rerunMigrations() {
  const { getDb, resetDbForTests } = await import("../src/lib/db");
  const db = getDb();
  db.prepare(
    "DELETE FROM meta WHERE key IN ('env_migrated_v1', 'handbook_memory_migrated_v1', 'handbook_release_migrated_v1')"
  ).run();
  resetDbForTests();
  return getDb();
}

describe("product center API routes", () => {
  it("serves product overview and knowledge to readable users and blocks outsiders", async () => {
    const { services, admin, qa, project } = await setupProject();
    const { NextRequest } = await import("next/server");
    const outsider = await services.createUser(admin, {
      username: "outsider",
      password: "secret1",
      role: "user",
    });
    const outsiderId: Identity = {
      kind: "user",
      userId: outsider.id,
      role: "user",
      username: outsider.username,
    };
    const userKey = services.createApiKey(admin, {
      name: "qa",
      role: "user",
      projectIds: [project.id],
    });
    const get = (url: string, key: string) =>
      new NextRequest(url, { headers: { authorization: `Bearer ${key}` } });

    const environment = await import("../src/lib/project-environments");
    const knowledge = await import("../src/lib/project-knowledge");
    environment.createEnvironment(admin, project.id, {
      name: "测试环境",
      kind: "test",
      url: "https://test.example.com",
      is_default: true,
    });
    knowledge.createKnowledge(admin, project.id, {
      category: "rule",
      title: "账单不能改",
      body: "看 src/lib/billing.ts",
    });

    const productRoute = await import("../src/app/api/projects/[id]/product/route");
    const productCtx = { params: Promise.resolve({ id: String(project.id) }) };
    const productRes = await productRoute.GET(
      get(`http://test/api/projects/${project.id}/product`, userKey.rawKey),
      productCtx
    );
    expect(productRes.status).toBe(200);
    const productBody = await productRes.json();
    expect(productBody.environments).toHaveLength(1);
    expect(productBody.knowledge).toHaveLength(1);
    expect(productBody.handbook.usage).toBe("");
    expect(productBody.handbook.confirmedPractices).toEqual([]);
    expect(productBody.handbook.releasedPractices).toEqual([]);
    expect(productBody.freshness.staleNotes).toEqual([]);

    const knowledgeRoute = await import("../src/app/api/projects/[id]/knowledge/route");
    const listRes = await knowledgeRoute.GET(
      get(`http://test/api/projects/${project.id}/knowledge?q=账单`, userKey.rawKey),
      productCtx
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.knowledge).toHaveLength(1);
    expect(listBody.knowledge[0].title).toBe("账单不能改");
    expect(listBody.knowledge[0].file_refs).toEqual(["src/lib/billing.ts"]);
    expect(listBody.environments[0].name).toBe("测试环境");

    const { productOverview } = await import("../src/lib/product-center");
    expect(() => productOverview(outsiderId, project.id)).toThrow("无权访问该项目");
    expect(qa.kind).toBe("user");
  });

  it("exposes environments and knowledgeCount on project list and detail", async () => {
    const { admin, project } = await setupProject();
    const { NextRequest } = await import("next/server");
    const adminKey = (await import("../src/lib/services")).createApiKey(admin, {
      name: "fixer",
      role: "admin",
    });
    const { createEnvironment } = await import("../src/lib/project-environments");
    const { createKnowledge } = await import("../src/lib/project-knowledge");
    await createEnvironment(admin, project.id, {
      name: "测试环境",
      kind: "test",
      url: "https://test.example.com",
      is_default: true,
      notes: "完整说明不应出现在列表",
    });
    await createKnowledge(admin, project.id, {
      category: "concept",
      title: "入口",
      body: "从首页进入",
    });

    const listRoute = await import("../src/app/api/projects/route");
    const listRes = await listRoute.GET(
      new NextRequest("http://test/api/projects", {
        headers: { authorization: `Bearer ${adminKey.rawKey}` },
      })
    );
    const listBody = await listRes.json();
    const row = listBody.projects.find((item: { id: number }) => item.id === project.id);
    expect(row.environments).toEqual([
      { id: expect.any(Number), name: "测试环境", kind: "test", url: "https://test.example.com", is_default: 1 },
    ]);
    expect(JSON.stringify(row.environments)).not.toContain("完整说明不应出现在列表");
    expect(row.knowledgeCount).toBe(1);

    const detailRoute = await import("../src/app/api/projects/[id]/route");
    const detailRes = await detailRoute.GET(
      new NextRequest(`http://test/api/projects/${project.id}`, {
        headers: { authorization: `Bearer ${adminKey.rawKey}` },
      }),
      { params: Promise.resolve({ id: String(project.id) }) }
    );
    const detailBody = await detailRes.json();
    expect(detailBody.environments).toHaveLength(1);
    expect(detailBody.knowledgeCount).toBe(1);
    expect(detailBody.project.handbook).toBeTruthy();
  });

  it("rejects writes from non-admin keys and non-editing users", async () => {
    const { services, admin, qa, project } = await setupProject();
    const { NextRequest } = await import("next/server");
    const userKey = services.createApiKey(admin, {
      name: "qa",
      role: "user",
      projectIds: [project.id],
    });
    const request = (method: string, url: string, body: unknown) =>
      new NextRequest(url, {
        method,
        headers: {
          authorization: `Bearer ${userKey.rawKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });

    const envRoute = await import("../src/app/api/projects/[id]/environments/route");
    const envCtx = { params: Promise.resolve({ id: String(project.id) }) };
    const deniedEnv = await envRoute.POST(
      request("POST", `http://test/api/projects/${project.id}/environments`, {
        name: "测试环境",
        kind: "test",
      }),
      envCtx
    );
    expect(deniedEnv.status).toBe(403);

    const knowledgeRoute = await import("../src/app/api/projects/[id]/knowledge/route");
    const deniedKnowledge = await knowledgeRoute.POST(
      request("POST", `http://test/api/projects/${project.id}/knowledge`, {
        category: "rule",
        title: "越权",
      }),
      envCtx
    );
    expect(deniedKnowledge.status).toBe(403);

    expect(qa.kind).toBe("user");
  });
});

describe("product center migrations", () => {
  it("migrates legacy environment fields into cards idempotently", async () => {
    const db = await openDb();
    const full = insertLegacyProject(db, {
      name: "三环境",
      code: "ENV1",
      devUrl: "https://dev.example.com",
      testUrl: "https://test.example.com",
      prodUrl: "https://prod.example.com",
      verifyEnv: "test",
    });
    const partial = insertLegacyProject(db, {
      name: "只有开发",
      code: "ENV2",
      devUrl: "https://dev2.example.com",
    });
    const empty = insertLegacyProject(db, { name: "没有环境", code: "ENV3" });

    const next = await rerunMigrations();
    const rows = (
      db: Awaited<ReturnType<typeof openDb>>,
      pid: number
    ) =>
      db
        .prepare(
          "SELECT name, kind, url, is_default, position FROM project_environments WHERE project_id = ? ORDER BY position, id"
        )
        .all(pid) as { name: string; kind: string; url: string; is_default: number; position: number }[];

    expect(rows(next, full)).toEqual([
      { name: "开发环境", kind: "dev", url: "https://dev.example.com", is_default: 0, position: 0 },
      { name: "测试环境", kind: "test", url: "https://test.example.com", is_default: 1, position: 1 },
      { name: "生产环境", kind: "prod", url: "https://prod.example.com", is_default: 0, position: 2 },
    ]);
    expect(rows(next, partial)).toEqual([
      { name: "开发环境", kind: "dev", url: "https://dev2.example.com", is_default: 0, position: 0 },
    ]);
    expect(rows(next, empty)).toEqual([]);
    expect(
      (next.prepare("SELECT value FROM meta WHERE key = 'env_migrated_v1'").get() as { value: string })
        .value
    ).toBeTruthy();

    // 已有的卡不再迁移、不重复建卡
    next
      .prepare("UPDATE project_environments SET name = '改过的名字' WHERE project_id = ?")
      .run(full);
    const again = await rerunMigrations();
    expect(rows(again, full).map((row) => row.name)).toContain("改过的名字");
    expect(rows(again, full)).toHaveLength(3);
    expect(rows(again, partial)).toHaveLength(1);
  });

  it("strips automatic handbook blocks into history knowledge without touching human text", async () => {
    const db = await openDb();
    const projectId = insertLegacyProject(db, { name: "迁出手册", code: "MIG1" });
    const human = "登录后先看项目列表。\n\n入口在左侧菜单。";
    const autoLines = [
      "- 2026-11-28 MIG1 旧的：旧表现",
      "- 2026-11-29 MIG1 新的：新表现",
    ];
    const boundariesHuman = "不要改账单。";
    const released = "上线说明人手写的。\n\n## 已发布\n- 2026-11-30 MIG1 发过的单";
    insertHandbook(db, projectId, {
      usage: `${human}\n\n## 已确认的做法\n${autoLines.join("\n")}`,
      boundaries: `${boundariesHuman}\n\n## 产品已经点过的\n- 2026-11-28 MIG1 可以做 某单`,
      release_notes: released,
    });

    const next = await rerunMigrations();
    const book = next
      .prepare("SELECT usage, boundaries, release_notes, updated_at FROM project_handbooks WHERE project_id = ?")
      .get(projectId) as { usage: string; boundaries: string; release_notes: string; updated_at: string };
    expect(book.usage).toBe(human);
    expect(book.usage).not.toContain("## 已确认的做法");
    expect(book.boundaries).toBe(boundariesHuman);
    expect(book.boundaries).not.toContain("## 产品已经点过的");
    expect(book.release_notes).toBe("上线说明人手写的。");
    expect(book.updated_at).not.toBe("2026-11-01T00:00:00.000Z");

    const knowledge = next
      .prepare(
        "SELECT category, title, body, source_kind, source_id, source_label, actor_type, actor_id, actor_label FROM project_knowledge WHERE project_id = ? ORDER BY id"
      )
      .all(projectId) as {
      category: string;
      title: string;
      body: string;
      source_kind: string;
      source_id: number | null;
      source_label: string;
      actor_type: string | null;
      actor_id: number | null;
      actor_label: string;
    }[];
    expect(knowledge).toHaveLength(2);
    expect(knowledge[0]).toMatchObject({
      category: "history",
      title: "历史已确认的做法（1）",
      body: autoLines.join("\n"),
      source_kind: "manual",
      source_id: null,
      source_label: "从手册自动迁出",
      actor_type: null,
      actor_id: null,
      actor_label: "系统",
    });
    expect(knowledge[1]).toMatchObject({
      category: "history",
      title: "历史已发布（1）",
      body: "- 2026-11-30 MIG1 发过的单",
      source_kind: "manual",
      source_label: "从手册自动迁出",
    });
    expect(
      (next.prepare("SELECT value FROM meta WHERE key = 'handbook_memory_migrated_v1'").get() as { value: string })
        .value
    ).toBeTruthy();
    expect(
      (next.prepare("SELECT value FROM meta WHERE key = 'handbook_release_migrated_v1'").get() as { value: string })
        .value
    ).toBeTruthy();

    const again = await rerunMigrations();
    expect(
      (again.prepare("SELECT COUNT(*) AS c FROM project_knowledge").get() as { c: number }).c
    ).toBe(2);
  });

  it("splits a long automatic block into multiple history entries", async () => {
    const db = await openDb();
    const projectId = insertLegacyProject(db, { name: "长块", code: "MIG2" });
    const line = `- ${"长".repeat(2000)}`;
    const huge = `- ${"巨".repeat(4000)}`;
    insertHandbook(db, projectId, {
      usage: `手写在前。\n\n## 已确认的做法\n${line}\n${line}\n${huge}`,
    });
    const next = await rerunMigrations();
    const rows = next
      .prepare("SELECT title, body FROM project_knowledge WHERE project_id = ? ORDER BY id")
      .all(projectId) as { title: string; body: string }[];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows[0].title).toBe("历史已确认的做法（1）");
    expect(rows[1].title).toBe("历史已确认的做法（2）");
    for (const row of rows) {
      expect(row.body.length).toBeLessThanOrEqual(3500);
      expect(row.body.length).toBeGreaterThan(0);
    }
    expect(rows[rows.length - 1].body).toBe(huge.slice(0, 3500));
    expect(
      (next.prepare("SELECT usage FROM project_handbooks WHERE project_id = ?").get(projectId) as { usage: string })
        .usage
    ).toBe("手写在前。");
  });

  it("leaves projects without automatic blocks untouched", async () => {
    const db = await openDb();
    const projectId = insertLegacyProject(db, { name: "干净", code: "MIG3" });
    insertHandbook(db, projectId, {
      usage: "手写用法。",
      boundaries: "手写边界。",
      release_notes: "手写上线说明。",
    });
    const next = await rerunMigrations();
    const book = next
      .prepare("SELECT usage, boundaries, release_notes, updated_at FROM project_handbooks WHERE project_id = ?")
      .get(projectId) as { usage: string; boundaries: string; release_notes: string; updated_at: string };
    expect(book).toEqual({
      usage: "手写用法。",
      boundaries: "手写边界。",
      release_notes: "手写上线说明。",
      updated_at: "2026-11-01T00:00:00.000Z",
    });
    expect(
      (next.prepare("SELECT COUNT(*) AS c FROM project_knowledge").get() as { c: number }).c
    ).toBe(0);
  });
});

describe("stripHandbookSection", () => {
  it("returns the bullets and removes only that heading block", async () => {
    const { stripHandbookSection } = await import("../src/lib/handbook-memory");
    const result = stripHandbookSection(
      "正文一\n\n## 已确认的做法\n- A\n- B\n\n正文二",
      "## 已确认的做法"
    );
    expect(result).toEqual({ body: "正文一\n\n正文二", section: "- A\n- B" });
    expect(stripHandbookSection("没有块", "## 已确认的做法")).toEqual({
      body: "没有块",
      section: "",
    });
    expect(
      stripHandbookSection("正文\n\n## 已确认的做法\n- 只有自动", "## 已确认的做法")
    ).toEqual({ body: "正文", section: "- 只有自动" });
  });
});

describe("confirmed practices", () => {
  it("lists only confirmed bugs by confirmation time with latest fix behavior", async () => {
    const { services, admin, qa, project } = await setupProject();
    const { listConfirmedPractices } = await import("../src/lib/confirmed-practices");

    const acked = services.createBug(qa, { projectId: project.id, title: "认可不属实" });
    services.transitionBug(admin, acked.id, "mark_invalid", "不属实");
    services.transitionBug(qa, acked.id, "accept_invalid");

    const invalid = services.createBug(qa, { projectId: project.id, title: "不属实单" });
    services.transitionBug(admin, invalid.id, "mark_invalid", "不属实");

    const first = services.createBug(qa, { projectId: project.id, title: "先确认的单" });
    services.transitionBug(admin, first.id, "start_fix");
    services.transitionBug(admin, first.id, "submit_fix", fixNote("旧表现"));
    services.transitionBug(admin, first.id, "release_fixes", "已随发布进入待确认");
    services.transitionBug(qa, first.id, "confirm_fix", "通过");

    const redo = services.createBug(qa, { projectId: project.id, title: "打回再确认" });
    services.transitionBug(admin, redo.id, "start_fix");
    services.transitionBug(admin, redo.id, "submit_fix", fixNote("第一次表现"));
    services.transitionBug(admin, redo.id, "release_fixes", "已随发布进入待确认");
    services.transitionBug(qa, redo.id, "reject_fix", "还不对");
    services.transitionBug(admin, redo.id, "start_fix");
    services.transitionBug(admin, redo.id, "submit_fix", fixNote("第二次表现"));
    services.transitionBug(admin, redo.id, "release_fixes", "已随发布进入待确认");
    services.transitionBug(qa, redo.id, "confirm_fix", "这次通过");

    const noBehavior = services.createBug(qa, { projectId: project.id, title: "没有表现说明" });
    services.transitionBug(admin, noBehavior.id, "start_fix");
    services.transitionBug(admin, noBehavior.id, "submit_fix", "## 改了什么\n只改了代码");
    services.transitionBug(admin, noBehavior.id, "release_fixes", "已随发布进入待确认");
    services.transitionBug(qa, noBehavior.id, "confirm_fix", "通过");

    const list = listConfirmedPractices(project.id);
    expect(list.map((row) => row.public_id)).not.toContain(acked.public_id);
    expect(list.map((row) => row.public_id)).not.toContain(invalid.public_id);
    const redoRows = list.filter((row) => row.public_id === redo.public_id);
    expect(redoRows).toHaveLength(1);
    expect(redoRows[0].behavior).toBe("第二次表现");
    expect(list.find((row) => row.public_id === first.public_id)?.behavior).toBe("旧表现");
    expect(list.find((row) => row.public_id === noBehavior.public_id)?.behavior).toBe("");
    expect(list.find((row) => row.public_id === noBehavior.public_id)?.line).not.toContain("：");

    services.deleteBug(admin, redo.id);
    expect(listConfirmedPractices(project.id).map((row) => row.public_id)).not.toContain(
      redo.public_id
    );
  });

  it("keeps boundaries unchanged on product decisions but records the decision", async () => {
    const { services, admin, qa, project } = await setupProject();
    const handbook = await import("../src/lib/handbook");
    handbook.updateHandbook(admin, project.id, { boundaries: "不要改账单。" });
    const bug = services.createBug(qa, { projectId: project.id, title: "新能力" });
    services.transitionBug(admin, bug.id, "request_product", "现在没有");
    services.transitionBug(admin, bug.id, "accept_product", "做这个");
    expect(handbook.getHandbook(project.id).boundaries).toBe("不要改账单。");
    expect(handbook.getHandbook(project.id).decisions[0]?.conclusion).toBe("accept");
    expect(handbook.getHandbook(project.id).decisions[0]?.public_id).toBe(bug.public_id);
  });
});

function fixNote(behavior: string) {
  return [
    "## 原来的问题",
    "点保存没有反应",
    "",
    "## 为什么会这样",
    "点下去没有提交",
    "",
    "## 改了什么",
    "点下去会提交",
    "",
    "## 现在的表现",
    behavior,
  ].join("\n");
}

describe("environment cards", () => {
  it("allows only account admins to create, update, and delete cards", async () => {
    const { services, admin, qa, project } = await setupProject();
    const env = await import("../src/lib/project-environments");
    const projectAdmin = await services.createUser(admin, {
      username: "pm-admin",
      password: "secret1",
      role: "user",
    });
    services.addMember(admin, project.id, projectAdmin.id, "admin");
    const pm: Identity = {
      kind: "user",
      userId: projectAdmin.id,
      role: "user",
      username: projectAdmin.username,
    };

    const card = env.createEnvironment(admin, project.id, {
      name: "本地彩排",
      kind: "test",
      url: "http://localhost:3100",
      how_to_verify: "登录后看列表",
      notes: "连本地库",
      owner: "周产品",
      is_default: true,
    });
    expect(card).toMatchObject({
      project_id: project.id,
      name: "本地彩排",
      kind: "test",
      url: "http://localhost:3100",
      is_default: 1,
    });

    for (const member of [qa, pm]) {
      expect(() =>
        env.createEnvironment(member, project.id, { name: "越权", kind: "dev" })
      ).toThrow("需要管理员权限");
      expect(() =>
        env.updateEnvironment(member, project.id, card.id, { name: "改" })
      ).toThrow("需要管理员权限");
      expect(() => env.deleteEnvironment(member, project.id, card.id)).toThrow(
        "需要管理员权限"
      );
    }

    const updated = env.updateEnvironment(admin, project.id, card.id, {
      name: "预发",
      url: "https://staging.example.com",
    });
    expect(updated.name).toBe("预发");
    expect(updated.url).toBe("https://staging.example.com");

    const left = env.deleteEnvironment(admin, project.id, card.id);
    expect(left).toEqual([]);
  });

  it("validates fields and enforces one default and max 20 cards", async () => {
    const { admin, project } = await setupProject();
    const env = await import("../src/lib/project-environments");

    expect(() => env.createEnvironment(admin, project.id, { name: " ", kind: "dev" })).toThrow(
      "环境名称必填"
    );
    expect(() =>
      env.createEnvironment(admin, project.id, { name: "长".repeat(41), kind: "dev" })
    ).toThrow("环境名称不能超过 40 字");
    expect(() =>
      env.createEnvironment(admin, project.id, { name: "坏分类", kind: "staging" })
    ).toThrow("环境分类无效");
    expect(() =>
      env.createEnvironment(admin, project.id, {
        name: "长地址",
        kind: "dev",
        url: `https://${"a".repeat(500)}`,
      })
    ).toThrow("环境地址不能超过 500 字");
    expect(() =>
      env.createEnvironment(admin, project.id, { name: "坏地址", kind: "dev", url: "ftp://x" })
    ).toThrow("环境地址格式无效");
    expect(() =>
      env.createEnvironment(admin, project.id, {
        name: "长怎么验",
        kind: "dev",
        how_to_verify: "验".repeat(1001),
      })
    ).toThrow("怎么验不能超过 1000 字");
    expect(() =>
      env.createEnvironment(admin, project.id, {
        name: "长说明",
        kind: "dev",
        notes: "说".repeat(1001),
      })
    ).toThrow("说明不能超过 1000 字");
    expect(() =>
      env.createEnvironment(admin, project.id, {
        name: "长负责人",
        kind: "dev",
        owner: "人".repeat(81),
      })
    ).toThrow("负责人不能超过 80 字");

    const first = env.createEnvironment(admin, project.id, {
      name: "开发",
      kind: "dev",
      url: "https://dev.example.com",
      is_default: true,
    });
    const second = env.createEnvironment(admin, project.id, {
      name: "测试",
      kind: "test",
      url: "https://test.example.com",
      is_default: true,
    });
    let cards = env.listEnvironments(project.id);
    expect(cards.find((c) => c.id === first.id)?.is_default).toBe(0);
    expect(cards.find((c) => c.id === second.id)?.is_default).toBe(1);

    // 删除默认卡不会自动指定另一张
    cards = env.deleteEnvironment(admin, project.id, second.id);
    expect(cards.every((c) => c.is_default === 0)).toBe(true);
    expect(env.acceptanceUrl(project.id)).toBe("https://dev.example.com");

    for (let i = cards.length; i < 20; i += 1) {
      env.createEnvironment(admin, project.id, { name: `环境${i}`, kind: "other" });
    }
    expect(env.listEnvironments(project.id)).toHaveLength(20);
    expect(() =>
      env.createEnvironment(admin, project.id, { name: "第21张", kind: "other" })
    ).toThrow("环境卡不能超过 20 张");

    expect(() => env.updateEnvironment(admin, project.id, 99999, { name: "无" })).toThrow(
      "环境卡不存在"
    );
    expect(() => env.deleteEnvironment(admin, project.id, 99999)).toThrow("环境卡不存在");
  });

  it("resolves acceptanceUrl by default card, then test, then dev, then legacy fields", async () => {
    const { services, admin, project } = await setupProject();
    const env = await import("../src/lib/project-environments");

    const prod = env.createEnvironment(admin, project.id, {
      name: "生产",
      kind: "prod",
      url: "https://prod.example.com",
    });
    env.createEnvironment(admin, project.id, {
      name: "开发",
      kind: "dev",
      url: "https://dev.example.com",
    });
    expect(env.acceptanceUrl(project.id)).toBe("https://dev.example.com");
    env.createEnvironment(admin, project.id, {
      name: "测试",
      kind: "test",
      url: "https://test.example.com",
    });
    expect(env.acceptanceUrl(project.id)).toBe("https://test.example.com");
    env.updateEnvironment(admin, project.id, prod.id, { is_default: 1 });
    expect(env.acceptanceUrl(project.id)).toBe("https://prod.example.com");
    env.deleteEnvironment(admin, project.id, prod.id);
    expect(env.acceptanceUrl(project.id)).toBe("https://test.example.com");

    // 没有卡时回退到旧字段
    const legacy = services.createProject(admin, { name: "旧环境项目", code: "LEG1" });
    const db = await openDb();
    db.prepare(
      "UPDATE projects SET dev_url = ?, test_url = ?, verify_env = ? WHERE id = ?"
    ).run(
      "https://legacy-dev.example.com",
      "https://legacy-test.example.com",
      "dev",
      legacy.id
    );
    expect(env.acceptanceUrl(legacy.id)).toBe("https://legacy-dev.example.com");
  });

  it("syncs legacy environment fields from updateProject into cards", async () => {
    const { services, admin, project } = await setupProject();
    const env = await import("../src/lib/project-environments");

    services.updateProject(admin, project.id, {
      dev_url: "https://dev.example.com",
      test_url: "https://test.example.com",
      verify_env: "test",
    });
    let cards = env.listEnvironments(project.id);
    expect(cards.map((c) => [c.kind, c.url, c.is_default])).toEqual([
      ["dev", "https://dev.example.com", 0],
      ["test", "https://test.example.com", 1],
    ]);

    services.updateProject(admin, project.id, {
      prod_url: "https://prod.example.com",
      verify_env: "prod",
    });
    cards = env.listEnvironments(project.id);
    expect(cards.map((c) => [c.kind, c.is_default])).toEqual([
      ["dev", 0],
      ["test", 0],
      ["prod", 1],
    ]);

    services.updateProject(admin, project.id, { test_url: "https://test2.example.com" });
    cards = env.listEnvironments(project.id);
    expect(cards.find((c) => c.kind === "test")?.url).toBe("https://test2.example.com");
    expect(cards.find((c) => c.kind === "prod")?.is_default).toBe(1);

    services.updateProject(admin, project.id, { dev_url: "" });
    cards = env.listEnvironments(project.id);
    expect(cards.map((c) => c.kind)).toEqual(["test", "prod"]);

    services.updateProject(admin, project.id, { verify_env: "" });
    cards = env.listEnvironments(project.id);
    expect(cards.every((c) => c.is_default === 0)).toBe(true);
  });
});

describe("knowledge entries", () => {
  it("supports manual CRUD with validation and permission checks", async () => {
    const { admin, qa, project } = await setupProject();
    const knowledge = await import("../src/lib/project-knowledge");

    expect(() =>
      knowledge.createKnowledge(admin, project.id, { category: "rule", title: " " })
    ).toThrow("标题必填");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, {
        category: "rule",
        title: "长".repeat(121),
      })
    ).toThrow("标题不能超过 120 字");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, {
        category: "rule",
        title: "长正文",
        body: "文".repeat(4001),
      })
    ).toThrow("正文不能超过 4000 字");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, { category: "history", title: "手选" })
    ).toThrow("分类无效");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, { category: "env", title: "错类" })
    ).toThrow("分类无效");
    expect(() =>
      knowledge.createKnowledge(qa, project.id, { category: "rule", title: "越权" })
    ).toThrow("需要管理员权限");

    const item = knowledge.createKnowledge(admin, project.id, {
      category: "rule",
      title: "账单不能改",
      body: "看 src/lib/billing.ts 和 app/api/pay/route.tsx 以及 src/lib/billing.ts",
    });
    expect(item).toMatchObject({
      category: "rule",
      title: "账单不能改",
      source_kind: "manual",
      source_id: null,
      source_label: "",
    });
    expect(item.file_refs).toEqual(["src/lib/billing.ts", "app/api/pay/route.tsx"]);

    const updated = knowledge.updateKnowledge(admin, project.id, item.id, {
      category: "boundary",
      title: "账单边界",
      body: "不碰账单模块",
    });
    expect(updated).toMatchObject({ category: "boundary", title: "账单边界" });
    expect(updated.file_refs).toEqual([]);

    expect(() =>
      knowledge.updateKnowledge(admin, project.id, item.id, { title: "" })
    ).toThrow("标题必填");
    expect(() =>
      knowledge.updateKnowledge(admin, project.id, item.id, { category: "history" })
    ).toThrow("分类无效");

    expect(knowledge.listKnowledge({ projectId: project.id, category: "boundary" })).toHaveLength(1);
    expect(knowledge.listKnowledge({ projectId: project.id, q: "账单" })).toHaveLength(1);
    expect(knowledge.listKnowledge({ projectId: project.id, q: "45%_" })).toHaveLength(0);

    expect(knowledge.listKnowledge({ projectId: project.id }).filter((i) => i.id === item.id)).toHaveLength(1);
    const left = knowledge.deleteKnowledge(admin, project.id, item.id);
    expect(left).toEqual([]);
    expect(() => knowledge.deleteKnowledge(admin, project.id, item.id)).toThrow("知识条目不存在");
    expect(() => knowledge.updateKnowledge(admin, project.id, 99999, { title: "无" })).toThrow(
      "知识条目不存在"
    );
  });

  it("creates knowledge from a completed ask run and rejects invalid runs", async () => {
    const { admin, qa, project } = await setupProject();
    const knowledge = await import("../src/lib/project-knowledge");
    const db = await openDb();
    const other = insertLegacyProject(db, { name: "别的项目", code: "OTH1" });

    const insertRun = (
      projectId: number,
      status: string,
      question: string,
      answer: string
    ) =>
      Number(
        db
          .prepare(
            `INSERT INTO ask_runs (
               project_id, actor_type, actor_id, thread_id, question, question_norm,
               status, answer, created_at, updated_at
             ) VALUES (?, 'user', 1, 'thread-1234', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            projectId,
            question,
            question.toLowerCase(),
            status,
            answer,
            "2026-12-01T00:00:00.000Z",
            "2026-12-01T00:00:00.000Z"
          ).lastInsertRowid
      );

    const doneId = insertRun(
      project.id,
      "done",
      "账单页怎么算金额？",
      "代码在 src/lib/billing.ts 里计算。\n\n判断：已经有了"
    );
    const item = knowledge.createKnowledge(admin, project.id, {
      fromAskRunId: doneId,
      title: "试图覆盖",
      body: "试图覆盖",
    });
    expect(item).toMatchObject({
      category: "faq",
      title: "账单页怎么算金额？",
      body: "代码在 src/lib/billing.ts 里计算。",
      source_kind: "ask_run",
      source_id: doneId,
      source_label: `问答 #${doneId}`,
    });
    expect(item.file_refs).toEqual(["src/lib/billing.ts"]);

    const failedId = insertRun(project.id, "failed", "失败的", "空");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, { fromAskRunId: failedId })
    ).toThrow("这次问答还没有回答");
    const streamingId = insertRun(project.id, "streaming", "进行中", "空");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, { fromAskRunId: streamingId })
    ).toThrow("这次问答还没有回答");
    const otherId = insertRun(other, "done", "别的项目", "别的回答");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, { fromAskRunId: otherId })
    ).toThrow("这次问答还没有回答");
    expect(() =>
      knowledge.createKnowledge(admin, project.id, { fromAskRunId: 999999 })
    ).toThrow("这次问答还没有回答");

    expect(() =>
      knowledge.createKnowledge(qa, project.id, { fromAskRunId: doneId })
    ).toThrow("需要管理员权限");

    expect(
      (db.prepare("SELECT COUNT(*) AS c FROM project_knowledge WHERE project_id = ?").get(project.id) as {
        c: number;
      }).c
    ).toBe(1);

    // 显式来源 ask_run 也要校验
    expect(() =>
      knowledge.createKnowledge(admin, project.id, {
        category: "faq",
        title: "来源校验",
        body: "x",
        sourceKind: "ask_run",
        sourceId: otherId,
      })
    ).toThrow("这次问答还没有回答");
  });

  it("scores and selects knowledge for ask prompts", async () => {
    const { admin, project } = await setupProject();
    const knowledge = await import("../src/lib/project-knowledge");
    const items = [
      knowledge.createKnowledge(admin, project.id, {
        category: "concept",
        title: "订单状态",
        body: "订单有 pending、paid、shipped 三种状态。",
      }),
      knowledge.createKnowledge(admin, project.id, {
        category: "flow",
        title: "退款流程",
        body: "退款先提交申请，再等财务审批。",
      }),
      knowledge.createKnowledge(admin, project.id, {
        category: "rule",
        title: "权限规则",
        body: "只有管理员能删除账单。",
      }),
    ];
    const terms = knowledge.knowledgeTerms("管理员怎么删除账单");
    expect(terms.length).toBeGreaterThan(0);
    expect(
      knowledge.scoreKnowledgeItem("管理员怎么删除账单", items[2], terms)
    ).toBeGreaterThan(
      knowledge.scoreKnowledgeItem("管理员怎么删除账单", items[1], terms)
    );
    expect(knowledge.scoreKnowledgeItem("管理员怎么删除账单", items[1], terms)).toBe(0);

    const selected = knowledge.selectKnowledgeForAsk("管理员怎么删除账单", items);
    expect(selected.map((s) => s.item.title)).toContain("权限规则");
    expect(selected.map((s) => s.item.title)).not.toContain("订单状态");

    expect(knowledge.selectKnowledgeForAsk("zzzzz", items)).toEqual([]);
  });
});

async function setupProject() {
  const services = await import("../src/lib/services");
  const owner = await services.setupAdmin("owner", "secret1");
  const admin: Identity = {
    kind: "user",
    userId: owner.id,
    role: "superadmin",
    username: owner.username,
  };
  const user = await services.createUser(admin, {
    username: "qa",
    password: "secret1",
    role: "user",
  });
  const project = services.createProject(admin, { name: "做法项目", code: "CFP" });
  services.addMember(admin, project.id, user.id);
  services.addMember(admin, project.id, owner.id, "admin");
  const qa: Identity = {
    kind: "user",
    userId: user.id,
    role: "user",
    username: user.username,
  };
  return { services, admin, qa, project };
}
