import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tmpRoot = path.join(os.tmpdir(), `bugboard-idem-${process.pid}`);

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

describe("createBug client request id", () => {
  it("returns the original bug when the same person retries", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("idem-admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const project = services.createProject(adminId, { name: "幂等", description: "" });
    services.addMember(adminId, project.id, admin.id, "admin");

    const first = services.createBug(adminId, {
      projectId: project.id,
      title: "第一次提交",
      body: "原文",
      clientRequestId: "retry-key-1",
    });
    const again = services.createBug(adminId, {
      projectId: project.id,
      title: "改过的标题",
      body: "不该盖掉",
      clientRequestId: "retry-key-1",
    });

    expect(first.freshlyCreated).toBe(true);
    expect(again.freshlyCreated).toBe(false);
    expect(again.id).toBe(first.id);
    expect(again.title).toBe("第一次提交");
    expect(again.body).toBe("原文");
    expect(services.getBugEvents(adminId, first.id)).toHaveLength(1);
    expect(services.listBugs(adminId, project.id)).toHaveLength(1);
  });

  it("creates a new bug when the request id is different or absent", async () => {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("idem-admin", "secret1");
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };
    const project = services.createProject(adminId, { name: "幂等", description: "" });
    services.addMember(adminId, project.id, admin.id, "admin");

    const first = services.createBug(adminId, {
      projectId: project.id,
      title: "甲",
      clientRequestId: "key-a",
    });
    const second = services.createBug(adminId, {
      projectId: project.id,
      title: "乙",
      clientRequestId: "key-b",
    });
    const plain = services.createBug(adminId, { projectId: project.id, title: "丙" });
    const blank = services.createBug(adminId, {
      projectId: project.id,
      title: "丁",
      clientRequestId: "  ",
    });

    expect(new Set([first.id, second.id, plain.id, blank.id]).size).toBe(4);
    expect(() =>
      services.createBug(adminId, {
        projectId: project.id,
        title: "坏标识",
        clientRequestId: "has space",
      })
    ).toThrow("提交标识无效");
  });
});
