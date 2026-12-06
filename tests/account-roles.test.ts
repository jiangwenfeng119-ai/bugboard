import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tmpRoot = path.join(os.tmpdir(), `bugboard-roles-${process.pid}`);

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

describe("account roles", () => {
  it("keeps the three system roles fixed and enforces a custom role", async () => {
    const services = await import("../src/lib/services");
    const roles = await import("../src/lib/account-roles");
    const { hasPermission } = await import("../src/lib/permissions");

    const owner = await services.setupAdmin("root", "secret1");
    const superId = {
      kind: "user" as const,
      userId: owner.id,
      role: "superadmin",
      username: owner.username,
    };
    const admin = await services.createUser(superId, {
      username: "ada",
      password: "secret1",
      role: "admin",
    });
    const adminId = {
      kind: "user" as const,
      userId: admin.id,
      role: "admin" as const,
      username: admin.username,
    };

    expect(roles.listAccountRoles().filter((role) => role.system).map((role) => role.name)).toEqual([
      "用户",
      "管理员",
      "超级管理员",
    ]);
    expect(() => roles.updateAccountRole(adminId, "admin", { name: "改掉" })).toThrow(/不能修改系统角色/);
    expect(() =>
      roles.updateAccountRole(adminId, "r_missing", { permissions: ["projects.delete"] })
    ).toThrow(/不能修改超出自己权限的角色|角色不存在/);

    const created = roles.createAccountRole(adminId, "产品经理");
    expect(() =>
      roles.updateAccountRole(adminId, created.id, { permissions: ["projects.delete"] })
    ).toThrow(/不能分配超出自己权限的角色/);

    const saved = roles.updateAccountRole(adminId, created.id, {
      permissions: ["projects.all", "bugs.accept", "bugs.report", "bugs.verify"],
    });
    expect(saved.permissions).toEqual(
      expect.arrayContaining(["projects.all", "bugs.accept", "bugs.report", "bugs.verify"])
    );

    const person = await services.createUser(adminId, {
      username: "pm",
      password: "secret1",
      role: created.id,
    });
    const pm = {
      kind: "user" as const,
      userId: person.id,
      role: created.id,
      username: person.username,
    };
    expect(hasPermission(pm, "projects.all")).toBe(true);
    expect(hasPermission(pm, "projects.delete")).toBe(false);

    const project = services.createProject(adminId, { name: "账本" });
    expect(services.listProjects(pm).map((item) => item.id)).toContain(project.id);

    const bug = services.createBug(adminId, {
      projectId: project.id,
      title: "按钮没反应",
    });
    services.transitionBug(pm, bug.id, "start_fix");
    expect(services.getBug(pm, bug.id).status).toBe("fixing");

    const member = await services.createUser(superId, {
      username: "qa",
      password: "secret1",
      role: "user",
    });
    services.addMember(adminId, project.id, member.id, "admin");
    const qa = {
      kind: "user" as const,
      userId: member.id,
      role: "user" as const,
      username: member.username,
    };
    const another = services.createBug(qa, { projectId: project.id, title: "第二张" });
    services.transitionBug(qa, another.id, "start_fix");
    expect(services.getBug(qa, another.id).status).toBe("fixing");

    expect(() => services.deleteProject(adminId, project.id)).toThrow(/无权删除项目/);
    expect(() => roles.deleteAccountRole(adminId, created.id)).toThrow(/还有账号在用/);
  });
});
