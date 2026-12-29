import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Identity } from "../src/lib/types";

const tmpRoot = path.join(os.tmpdir(), `bugboard-work-loop-${process.pid}`);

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

async function setup() {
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
  const project = services.createProject(admin, { name: "工作项目", code: "WRK" });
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

const FIX_NOTE = [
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
  "点保存之后列表里能看到这条",
  "",
  "## 请这样重测",
  "1. 打开列表",
].join("\n");

function readyBug(
  services: Awaited<ReturnType<typeof setup>>["services"],
  admin: Identity,
  qa: Identity,
  projectId: number,
  title: string
) {
  const bug = services.createBug(qa, { projectId, title });
  services.transitionBug(admin, bug.id, "start_fix");
  services.transitionBug(admin, bug.id, "submit_fix", FIX_NOTE);
  return bug;
}

describe("work loop", () => {
  it("shows the retest line on the reporter's close list and drops it from the shared queue", async () => {
    const { services, admin, qa, project } = await setup();
    const bug = readyBug(services, admin, qa, project.id, "点保存没有反应");
    services.transitionBug(admin, bug.id, "release_fixes", "已随发布进入待确认");
    const close = services.listCloseInbox(qa);
    expect(close.fresh.total).toBe(1);
    expect(close.fresh.groups[0]?.items[0]?.detail).toContain("打开列表");
    expect(services.listCloseInbox(admin).fresh.total).toBe(0);
    const shared = services.withoutInboxItems(services.listInbox(qa), new Set([bug.id]));
    expect(shared.total).toBe(0);
    expect(services.listInbox(qa).total).toBe(1);
  });

  it("keeps a week-old invalid ticket in its own close group", async () => {
    const { services, admin, qa, project } = await setup();
    const bug = services.createBug(qa, { projectId: project.id, title: "这不是故障" });
    services.transitionBug(admin, bug.id, "mark_invalid", "按现在的做法这样就对");
    const { getDb } = await import("../src/lib/db");
    getDb()
      .prepare("UPDATE bugs SET updated_at = ? WHERE id = ?")
      .run("2026-12-01T00:00:00.000Z", bug.id);
    const close = services.listCloseInbox(qa);
    expect(close.fresh.total).toBe(0);
    expect(close.stale.total).toBe(1);
    expect(close.stale.groups[0]?.items[0]?.detail).toContain("按现在的做法这样就对");
  });

  it("keeps confirmed fixes out of 现在怎么用 and lists them dynamically", async () => {
    const { services, admin, qa, project } = await setup();
    const handbook = await import("../src/lib/handbook");
    const { listConfirmedPractices } = await import("../src/lib/confirmed-practices");
    handbook.updateHandbook(admin, project.id, { usage: "登录后先看项目列表。" });
    const bug = readyBug(services, admin, qa, project.id, "点保存没有反应");
    services.transitionBug(admin, bug.id, "release_fixes", "已随发布进入待确认");
    services.transitionBug(qa, bug.id, "confirm_fix", "重测通过");
    const usage = handbook.getHandbook(project.id).usage;
    expect(usage).toBe("登录后先看项目列表。");
    expect(usage).not.toContain("## 已确认的做法");
    expect(usage).not.toContain(bug.public_id);
    expect(handbook.getHandbook(project.id).boundaries).toBe("");
    const practices = listConfirmedPractices(project.id);
    expect(practices).toHaveLength(1);
    expect(practices[0]).toMatchObject({
      bug_id: bug.id,
      public_id: bug.public_id,
      title: "点保存没有反应",
      behavior: "点保存之后列表里能看到这条",
    });
    expect(practices[0].line).toContain(bug.public_id);
    expect(practices[0].line).toContain("点保存之后列表里能看到这条");
  });

  it("lists a successful release as 已发布 and skips a failed one", async () => {
    const { services, admin, qa, project } = await setup();
    const handbook = await import("../src/lib/handbook");
    const release = await import("../src/lib/release");
    const { listReleasedPractices } = await import("../src/lib/released-practices");
    const shipped = readyBug(services, admin, qa, project.id, "会发布");
    release.markReleased(admin, project.id, { trigger: "manual", result: "failed", detail: "构建失败" });
    expect(handbook.getHandbook(project.id).release_notes).toBe("");
    expect(listReleasedPractices(project.id)).toEqual([]);
    expect(services.getBug(admin, shipped.id).status).toBe("ready_to_release");

    release.markReleased(admin, project.id, { trigger: "manual" });
    expect(handbook.getHandbook(project.id).release_notes).toBe("");
    const practices = listReleasedPractices(project.id);
    expect(practices).toHaveLength(1);
    expect(practices[0].public_id).toBe(shipped.public_id);
    expect(practices[0].title).toBe("会发布");
    expect(services.getBug(admin, shipped.id).status).toBe("awaiting_confirm");

    release.markReleased(admin, project.id, { trigger: "manual" });
    expect(listReleasedPractices(project.id)).toHaveLength(1);
  });

  it("still records a release when the project does not advance bug status", async () => {
    const { services, admin, qa, project } = await setup();
    const handbook = await import("../src/lib/handbook");
    const release = await import("../src/lib/release");
    const { getDb, nowIso } = await import("../src/lib/db");
    getDb()
      .prepare(
        `INSERT INTO project_dispatch (project_id, updated_at, release_advances_bugs)
         VALUES (?, ?, 0)`
      )
      .run(project.id, nowIso());
    const bug = readyBug(services, admin, qa, project.id, "只记账的发布");
    release.markReleased(admin, project.id, { trigger: "manual" });
    expect(services.getBug(admin, bug.id).status).toBe("ready_to_release");
    expect(handbook.getHandbook(project.id).release_notes).toBe("");
    const { listReleasedPractices } = await import("../src/lib/released-practices");
    expect(listReleasedPractices(project.id).map((row) => row.public_id)).toContain(bug.public_id);
  });

  it("opens a project onto fix, product, already-exists, and declined lanes", async () => {
    const { services, admin, qa, project } = await setup();
    const { getDb, nowIso } = await import("../src/lib/db");
    const pending = services.createBug(qa, { projectId: project.id, title: "保存失败" });
    const product = services.createBug(qa, { projectId: project.id, title: "要删除" });
    services.transitionBug(admin, product.id, "request_product", "现在没有删除");
    services.transitionBug(admin, product.id, "decline_product", "不做");
    const waiting = services.createBug(qa, { projectId: project.id, title: "要导出" });
    services.transitionBug(admin, waiting.id, "request_product", "现在没有导出");
    const t = nowIso();
    getDb()
      .prepare(
        `INSERT INTO ask_runs (
           project_id, actor_type, actor_id, thread_id, question, question_norm, status,
           judgment, answer, created_at, updated_at
         ) VALUES (?, 'user', ?, 'thread-1', ?, ?, 'done', 'exists', ?, ?, ?)`
      )
      .run(project.id, qa.userId, "删除在哪里", "删除在哪里", "报障页现在没有删除。", t, t);

    const { loadProjectWork } = await import("../src/lib/work-board");
    const work = loadProjectWork(qa, project.id);
    expect(work.fix.map((bug) => bug.id)).toEqual([pending.id]);
    expect(work.fix[0]?.reporter_label).toBe("qa");
    expect(work.fix[0]?.created_at).toBeTruthy();
    expect(work.product.map((bug) => bug.id)).toEqual([waiting.id]);
    expect(work.product[0]?.reporter_label).toBe("qa");
    expect(work.declined.map((item) => item.public_id)).toEqual([product.public_id]);
    expect(work.exists.map((item) => item.question)).toEqual(["删除在哪里"]);
  });
});
