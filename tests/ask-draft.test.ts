import { createHmac } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tmpRoot = path.join(os.tmpdir(), `bugboard-draft-${process.pid}`);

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

function sign(secret: string, body: string) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

describe("ask drafts", () => {
  it("keeps an open draft on the author's todo until submit or end", async () => {
    const services = await import("../src/lib/services");
    const drafts = await import("../src/lib/ask-draft");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = { kind: "user" as const, userId: admin.id, role: "admin" as const, username: admin.username };
    const user = await services.createUser(adminId, { username: "qa", password: "secret1", role: "user" });
    const project = services.createProject(adminId, { name: "App A", description: "demo" });
    services.addMember(adminId, project.id, user.id);
    const qa = { kind: "user" as const, userId: user.id, role: "user" as const, username: user.username };

    expect(drafts.saveAskDraft(qa, project.id, { threadId: "threadraft01", title: "", body: "", asked: false })).toBeNull();
    expect(services.listInbox(qa).total).toBe(0);

    const draft = drafts.saveAskDraft(qa, project.id, {
      threadId: "threadraft01",
      title: "",
      body: "",
      unsentQuestion: "积分入口在哪",
      asked: false,
    });
    expect(draft?.id).toBeGreaterThan(0);
    const mine = services.listInbox(qa);
    expect(mine.total).toBe(1);
    expect(mine.groups[0]?.items[0]).toMatchObject({
      publicId: "草稿",
      title: "积分入口在哪",
      hint: "继续填写",
      draftId: draft?.id,
    });
    expect(mine.groups[0]?.counts[0]).toMatchObject({ kind: "draft", label: "草稿", count: 1 });
    expect(services.listInbox(adminId).total).toBe(0);

    const { getDb } = await import("../src/lib/db");
    const now = "2026-12-17T01:00:00.000Z";
    getDb()
      .prepare(
        `INSERT INTO ask_runs (
           project_id, actor_type, actor_id, thread_id, question, question_norm, status, judgment, answer,
           created_at, updated_at
         ) VALUES (?, 'user', ?, 'threadraft01', '积分入口在哪', '积分入口在哪', 'done', 'file', '判断：建议报障', ?, ?)`
      )
      .run(project.id, user.id, now, now);
    getDb()
      .prepare(
        `INSERT INTO ask_runs (
           project_id, actor_type, actor_id, thread_id, question, question_norm, status,
           created_at, updated_at
         ) VALUES (?, 'user', ?, 'threadraft01', '还在查', '还在查', 'streaming', ?, ?)`
      )
      .run(project.id, user.id, now, now);

    const bug = services.createBug(qa, {
      projectId: project.id,
      title: "积分入口找不到",
      body: "打开后是空的",
      priority: "p2",
      askDraftId: draft?.id,
    });
    expect(services.listInbox(qa).items ? services.listInbox(qa).total : services.listInbox(qa).total).toBe(0);
    expect(services.getBug(qa, bug.id).ask_thread_id).toBe("threadraft01");
    const { buildWakePrompt } = await import("../src/lib/dispatch");
    const prompt = buildWakePrompt(services.getProject(qa, project.id), services.getBug(qa, bug.id), "created");
    expect(prompt).toContain("积分入口在哪");
    expect(prompt).toContain("判断：建议报障");
    expect(prompt).not.toContain("还在查");
    expect(drafts.listLandedAsk(project.id, "threadraft01").map((turn) => turn.question)).toEqual(["积分入口在哪"]);
  });

  it("drops a late answer after the draft is ended", async () => {
    const services = await import("../src/lib/services");
    const drafts = await import("../src/lib/ask-draft");
    const admin = await services.setupAdmin("admin", "secret1");
    const adminId = { kind: "user" as const, userId: admin.id, role: "admin" as const, username: admin.username };
    const project = services.createProject(adminId, { name: "App A", description: "demo" });
    services.addMember(adminId, project.id, admin.id, "admin");
    const { getDb } = await import("../src/lib/db");
    getDb()
      .prepare(
        `INSERT INTO project_dispatch (project_id, webhook_url, webhook_secret, updated_at)
         VALUES (?, 'http://127.0.0.1:9/wake', 'whsec_test', '2026-12-17T01:00:00.000Z')`
      )
      .run(project.id);
    const draft = drafts.saveAskDraft(adminId, project.id, {
      threadId: "threadraft02",
      title: "草稿",
      body: "正文",
    });
    const now = "2026-12-17T01:00:00.000Z";
    const run = getDb()
      .prepare(
        `INSERT INTO ask_runs (
           project_id, actor_type, actor_id, thread_id, question, question_norm, status, seq,
           created_at, updated_at
         ) VALUES (?, 'user', ?, 'threadraft02', '还在查', '还在查', 'streaming', 1, ?, ?)`
      )
      .run(project.id, admin.id, now, now);
    drafts.endAskDraft(adminId, project.id, draft!.id);
    expect(services.listActionInbox(adminId).total).toBe(0);
    const { acceptAskCallback } = await import("../src/lib/ask-store");
    const body = JSON.stringify({ runId: Number(run.lastInsertRowid), seq: 2, kind: "done", text: "判断：建议报障" });
    expect(acceptAskCallback(body, `sha256=${sign("whsec_test", body)}`)).toEqual({ skip: true });
    const saved = getDb().prepare("SELECT status, answer FROM ask_runs WHERE id = ?").get(Number(run.lastInsertRowid)) as {
      status: string;
      answer: string;
    };
    expect(saved.status).toBe("streaming");
    expect(saved.answer).toBe("");
  });
});
