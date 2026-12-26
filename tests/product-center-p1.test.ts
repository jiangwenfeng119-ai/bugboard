import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
  db.prepare("DELETE FROM meta WHERE key IN ('env_migrated_v1', 'handbook_memory_migrated_v1')").run();
  resetDbForTests();
  return getDb();
}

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
    expect(book.release_notes).toBe(released);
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
    expect(knowledge).toHaveLength(1);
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
    expect(
      (next.prepare("SELECT value FROM meta WHERE key = 'handbook_memory_migrated_v1'").get() as { value: string })
        .value
    ).toBeTruthy();

    const again = await rerunMigrations();
    expect(
      (again.prepare("SELECT COUNT(*) AS c FROM project_knowledge").get() as { c: number }).c
    ).toBe(1);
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
      release_notes: "## 已发布\n- 2026-11-30 MIG3 发过的单",
    });
    const next = await rerunMigrations();
    const book = next
      .prepare("SELECT usage, boundaries, release_notes, updated_at FROM project_handbooks WHERE project_id = ?")
      .get(projectId) as { usage: string; boundaries: string; release_notes: string; updated_at: string };
    expect(book).toEqual({
      usage: "手写用法。",
      boundaries: "手写边界。",
      release_notes: "## 已发布\n- 2026-11-30 MIG3 发过的单",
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
