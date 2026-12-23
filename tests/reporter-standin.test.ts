import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tmpRoot = path.join(os.tmpdir(), `bugboard-standin-${process.pid}`);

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

async function setupProject() {
  const services = await import("../src/lib/services");
  const admin = await services.setupAdmin("admin-standin", "secret1");
  const adminId = {
    kind: "user" as const,
    userId: admin.id,
    role: "admin" as const,
    username: admin.username,
  };
  const reporter = await services.createUser(adminId, {
    username: "gone.reporter",
    password: "secret1",
    role: "user",
  });
  const pm = await services.createUser(adminId, {
    username: "marshal.jiang",
    password: "secret1",
    role: "user",
  });
  const other = await services.createUser(adminId, {
    username: "other.person",
    password: "secret1",
    role: "user",
  });
  const reporterId = {
    kind: "user" as const,
    userId: reporter.id,
    role: "user" as const,
    username: reporter.username,
  };
  const pmId = {
    kind: "user" as const,
    userId: pm.id,
    role: "user" as const,
    username: pm.username,
  };
  const otherId = {
    kind: "user" as const,
    userId: other.id,
    role: "user" as const,
    username: other.username,
  };
  const project = services.createProject(adminId, { name: "接手", description: "" });
  services.updateProject(adminId, project.id, { product_manager: "Marshal Jiang" });
  services.addMember(adminId, project.id, reporter.id);
  services.addMember(adminId, project.id, pm.id);
  services.addMember(adminId, project.id, other.id);
  services.addMember(adminId, project.id, admin.id, "admin");
  return { services, adminId, reporter, reporterId, pm, pmId, otherId, project };
}

async function shipFix(
  services: Awaited<ReturnType<typeof setupProject>>["services"],
  adminId: Awaited<ReturnType<typeof setupProject>>["adminId"],
  bugId: number
) {
  services.transitionBug(adminId, bugId, "start_fix");
  services.transitionBug(adminId, bugId, "submit_fix", "已经修好");
  services.transitionBug(adminId, bugId, "release_fixes");
}

describe("deleted reporter handoff", () => {
  it("hands awaiting confirm and invalid tickets to the product manager", async () => {
    const { services, adminId, reporter, reporterId, pmId, otherId, project } =
      await setupProject();
    const confirmBug = services.createBug(reporterId, {
      projectId: project.id,
      title: "待确认接手",
    });
    await shipFix(services, adminId, confirmBug.id);
    const invalidBug = services.createBug(reporterId, {
      projectId: project.id,
      title: "不属实接手",
    });
    services.transitionBug(adminId, invalidBug.id, "mark_invalid", "已经有这个功能");

    services.deleteUser(adminId, reporter.id);

    const waiting = services.getBug(pmId, confirmBug.id);
    expect(waiting.status).toBe("awaiting_confirm");
    expect(services.bugActions(pmId, waiting)).toEqual(
      expect.arrayContaining(["confirm_fix", "reject_fix"])
    );
    expect(services.bugActions(adminId, waiting)).not.toContain("confirm_fix");
    expect(services.bugActions(otherId, waiting)).not.toContain("confirm_fix");
    expect(services.bugWaitingLabel(waiting)).toBe("marshal.jiang");
    expect(() => services.transitionBug(adminId, confirmBug.id, "confirm_fix")).toThrow(
      /仅接手这张单的人/
    );

    const denied = services.getBug(pmId, invalidBug.id);
    expect(services.bugActions(pmId, denied)).toEqual(
      expect.arrayContaining(["accept_invalid", "dispute_invalid"])
    );
    expect(services.bugActions(adminId, denied)).not.toContain("accept_invalid");
    expect(services.listCloseInbox(pmId).fresh.total).toBe(2);
    expect(services.listCloseInbox(adminId).fresh.total).toBe(0);
    expect(services.listInbox(otherId).total).toBe(0);

    services.transitionBug(pmId, confirmBug.id, "confirm_fix", "已经看到修好了");
    expect(services.getBug(pmId, confirmBug.id).status).toBe("confirmed");
    services.transitionBug(pmId, invalidBug.id, "accept_invalid", "认可");
    expect(services.getBug(pmId, invalidBug.id).status).toBe("acknowledged");
  });

  it("hands reporter work to project admins when the product manager cannot take it", async () => {
    const { services, adminId, reporter, reporterId, pm, pmId, project } =
      await setupProject();
    const infoBug = services.createBug(reporterId, {
      projectId: project.id,
      title: "待补充接手",
    });
    services.transitionBug(adminId, infoBug.id, "request_info", "请补一张截图");
    services.deleteUser(adminId, reporter.id);
    services.deleteUser(adminId, pm.id);

    const waiting = services.getBug(adminId, infoBug.id);
    expect(waiting.status).toBe("needs_info");
    expect(services.bugActions(adminId, waiting)).toContain("provide_info");
    expect(services.bugWaitingLabel(waiting)).toBe("项目管理员");
    expect(services.listCloseInbox(adminId).fresh.groups[0]?.items.map((item) => item.title)).toEqual(
      ["待补充接手"]
    );
    expect(() => services.getBug(pmId, infoBug.id)).toThrow();

    services.transitionBug(adminId, infoBug.id, "provide_info", "截图补上了");
    expect(services.getBug(adminId, infoBug.id).status).toBe("pending");
  });

  it("keeps reporter actions with the original reporter while that account still exists", async () => {
    const { services, adminId, reporterId, pmId, project } = await setupProject();
    const bug = services.createBug(reporterId, {
      projectId: project.id,
      title: "原报障人还在",
    });
    await shipFix(services, adminId, bug.id);
    const waiting = services.getBug(reporterId, bug.id);
    expect(services.bugActions(reporterId, waiting)).toContain("confirm_fix");
    expect(services.bugActions(pmId, waiting)).not.toContain("confirm_fix");
    expect(services.bugActions(adminId, waiting)).not.toContain("confirm_fix");
    expect(services.bugWaitingLabel(waiting)).toBe("gone.reporter");
  });
});
