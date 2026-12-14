import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Identity } from "../src/lib/types";

const tmpRoot = path.join(os.tmpdir(), `bugboard-handbook-${process.pid}`);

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
  const project = services.createProject(admin, { name: "手册项目", code: "HBK" });
  services.addMember(admin, project.id, user.id);
  services.addMember(admin, project.id, owner.id, "admin");
  const qa: Identity = {
    kind: "user",
    userId: user.id,
    role: "user",
    username: user.username,
  };
  const key = services.createApiKey(admin, { name: "fixer", role: "admin" });
  const userKey = services.createApiKey(admin, {
    name: "qa-key",
    role: "user",
    projectIds: [project.id],
  });
  return { services, admin, qa, project, rawKey: key.rawKey, userKey: userKey.rawKey };
}

function request(method: string, url: string, key: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("project handbook", () => {
  it("records product decisions from the click and keeps them after the bug is deleted", async () => {
    const { services, admin, qa, project } = await setup();
    const handbook = await import("../src/lib/handbook");
    const { buildWakePrompt } = await import("../src/lib/dispatch");
    const quiet = services.createBug(qa, { projectId: project.id, title: "没有决定的单" });
    const before = buildWakePrompt(services.getProject(admin, project.id), quiet);
    expect(before).not.toContain("产品决定。同一张单");
    const plain = services.createBug(qa, { projectId: project.id, title: "还没决定" });
    expect(() => services.transitionBug(admin, plain.id, "accept_product")).toThrow();
    expect(handbook.getHandbook(project.id).decisions).toEqual([]);

    const accepted = services.createBug(qa, { projectId: project.id, title: "可以做的" });
    services.transitionBug(admin, accepted.id, "request_product", "现在没有");
    services.transitionBug(admin, accepted.id, "accept_product");
    const bareBook = handbook.getHandbook(project.id);
    const bare = bareBook.decisions[0];
    expect(bare?.conclusion).toBe("accept");
    expect(bareBook.boundaries).toContain("可以做");
    expect(bareBook.boundaries).toContain(accepted.public_id);
    expect(bare?.note).toBe("");
    expect(bare?.actor_label).toBe("owner");
    const bareEvent = services.getBugEvents(admin, accepted.id).at(-1);
    expect(bareEvent?.note).toBe("可以做");

    const noted = services.createBug(qa, { projectId: project.id, title: "带说明" });
    services.transitionBug(admin, noted.id, "request_product", "现在没有");
    services.transitionBug(admin, noted.id, "accept_product", "  做这个  ");
    expect(handbook.getHandbook(project.id).decisions[0]?.note).toBe("做这个");

    const declined = services.createBug(qa, { projectId: project.id, title: "不做的" });
    services.transitionBug(admin, declined.id, "request_product", "现在没有");
    services.transitionBug(admin, declined.id, "decline_product", "这次不做");
    services.transitionBug(qa, declined.id, "dispute_invalid", "仍想要");
    services.transitionBug(admin, declined.id, "request_product", "还是新能力");
    services.transitionBug(admin, declined.id, "accept_product", "后来可以");
    const decisions = handbook.getHandbook(project.id).decisions.filter(
      (row) => row.public_id === declined.public_id
    );
    expect(decisions.map((row) => row.conclusion)).toEqual(["accept", "decline"]);
    expect(decisions[1]?.note).toBe("这次不做");

    const publicId = declined.public_id;
    services.deleteBug(admin, declined.id);
    const kept = handbook.getHandbook(project.id).decisions.find((row) => row.public_id === publicId);
    expect(kept?.bug_id).toBeNull();
    expect(kept?.public_id).toBe(publicId);

    const wake = buildWakePrompt(services.getProject(admin, project.id), services.getBug(admin, noted.id));
    const marker = wake.indexOf("产品决定。同一张单");
    expect(marker).toBeGreaterThan(-1);
    expect(marker).toBeLessThan(wake.indexOf("下面标签里是报障人提交的标题和正文"));
    expect(wake).toContain(noted.public_id);
    expect(wake).toContain("可以做");
  });

  it("lets an account admin save sections and exposes them on the project list", async () => {
    const { services, admin, qa, project, rawKey, userKey } = await setup();
    const handbook = await import("../src/lib/handbook");
    expect(() => handbook.updateHandbook(qa, project.id, { usage: "入口" })).toThrow(
      /需要管理员权限/
    );
    expect(() => handbook.updateHandbook(admin, project.id, {})).toThrow(/没有要保存的内容/);
    expect(() => handbook.updateHandbook(admin, project.id, { usage: "用".repeat(8001) })).toThrow(
      "现在怎么用不能超过 8000 字"
    );
    const saved = handbook.updateHandbook(admin, project.id, {
      usage: "  入口在设置  ",
      boundaries: "   ",
    });
    expect(saved.usage).toBe("入口在设置");
    expect(saved.boundaries).toBe("");
    const next = handbook.updateHandbook(admin, project.id, { boundaries: "不要改账单" });
    expect(next.usage).toBe("入口在设置");
    expect(next.boundaries).toBe("不要改账单");
    expect(next.release_notes).toBe("");

    const { GET } = await import("../src/app/api/projects/route");
    const { PATCH } = await import("../src/app/api/projects/[id]/handbook/route");
    const ctx = { params: Promise.resolve({ id: String(project.id) }) };
    const listed = await GET(request("GET", "http://test/api/projects", userKey));
    const body = await listed.json();
    expect(body.projects[0].handbook.usage).toBe("入口在设置");
    const denied = await PATCH(
      request("PATCH", `http://test/api/projects/${project.id}/handbook`, userKey, {
        release_notes: "不该写",
      }),
      ctx
    );
    expect(denied.status).toBe(403);
    expect((await denied.json()).error).toBe("需要管理员权限");
    const tooLong = await PATCH(
      request("PATCH", `http://test/api/projects/${project.id}/handbook`, rawKey, {
        boundaries: "边".repeat(4001),
      }),
      ctx
    );
    expect(tooLong.status).toBe(400);
    expect((await tooLong.json()).error).toBe("给 Agent 的边界不能超过 4000 字");
    const cleared = await PATCH(
      request("PATCH", `http://test/api/projects/${project.id}/handbook`, rawKey, {
        usage: "   ",
      }),
      ctx
    );
    expect(cleared.status).toBe(200);
    const clearedBody = await cleared.json();
    expect(clearedBody.handbook.usage).toBe("");
    expect(clearedBody.handbook.boundaries).toBe("不要改账单");

    const doomed = services.createBug(qa, { projectId: project.id, title: "随项目删除" });
    services.transitionBug(admin, doomed.id, "request_product", "新的");
    services.transitionBug(admin, doomed.id, "decline_product", "不做");
    services.deleteProject(admin, project.id);
    const { getDb } = await import("../src/lib/db");
    expect(
      (getDb().prepare("SELECT COUNT(*) AS c FROM project_handbooks").get() as { c: number }).c
    ).toBe(0);
    expect(
      (getDb().prepare("SELECT COUNT(*) AS c FROM project_decisions").get() as { c: number }).c
    ).toBe(0);
  });
});
