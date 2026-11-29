import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tmpRoot = path.join(os.tmpdir(), `bugboard-user-email-${process.pid}`);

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

describe("user email", () => {
  async function adminIdentity() {
    const services = await import("../src/lib/services");
    const admin = await services.setupAdmin("owner", "secret1");
    return {
      services,
      identity: {
        kind: "user" as const,
        userId: admin.id,
        role: "superadmin" as const,
        username: admin.username,
      },
    };
  }

  it("stores email on create and list, and allows empty email", async () => {
    const { services, identity } = await adminIdentity();
    const withEmail = await services.createUser(identity, {
      username: "alice",
      password: "secret1",
      role: "user",
      email: "alice@example.com",
    });
    expect(withEmail.email).toBe("alice@example.com");

    const blank = await services.createUser(identity, {
      username: "bob",
      password: "secret1",
      role: "user",
    });
    expect(blank.email).toBe("");

    const listed = services.listUsers(identity);
    expect(listed.find((u) => u.id === withEmail.id)?.email).toBe(
      "alice@example.com"
    );
    expect(listed.find((u) => u.id === blank.id)?.email).toBe("");
  });

  it("updates email and rejects invalid addresses", async () => {
    const { services, identity } = await adminIdentity();
    const user = await services.createUser(identity, {
      username: "carol",
      password: "secret1",
      role: "user",
      email: "carol@old.example",
    });

    const updated = await services.updateUser(identity, user.id, {
      email: "carol@new.example",
    });
    expect(updated.email).toBe("carol@new.example");

    const cleared = await services.updateUser(identity, user.id, { email: "" });
    expect(cleared.email).toBe("");

    await expect(
      services.createUser(identity, {
        username: "bad",
        password: "secret1",
        role: "user",
        email: "not-an-email",
      })
    ).rejects.toThrow(/邮箱/);

    await expect(
      services.updateUser(identity, user.id, { email: "also bad" })
    ).rejects.toThrow(/邮箱/);
  });

  it("exposes reporterEmail on bug detail for user reporters", async () => {
    const { services, identity } = await adminIdentity();
    const reporter = await services.createUser(identity, {
      username: "reporter",
      password: "secret1",
      role: "user",
      email: "reporter@example.com",
    });
    const project = services.createProject(identity, { name: "Mail Proj" });
    services.addMember(identity, project.id, reporter.id);

    const reporterId = {
      kind: "user" as const,
      userId: reporter.id,
      role: "user" as const,
      username: reporter.username,
    };
    const bug = services.createBug(reporterId, {
      projectId: project.id,
      title: "需要通知",
    });

    expect(services.resolveReporterEmail(bug.reporter_type, bug.reporter_id)).toBe(
      "reporter@example.com"
    );

    await services.updateUser(identity, reporter.id, { email: "" });
    expect(services.resolveReporterEmail(bug.reporter_type, bug.reporter_id)).toBe(
      ""
    );

    const key = services.createApiKey(identity, {
      name: "bot",
      role: "user",
      projectIds: [project.id],
    });
    const keyBug = services.createBug(
      {
        kind: "api_key",
        apiKeyId: key.id,
        role: "user",
        name: key.name,
        projectIds: [project.id],
      },
      { projectId: project.id, title: "Key 报障" }
    );
    expect(
      services.resolveReporterEmail(keyBug.reporter_type, keyBug.reporter_id)
    ).toBe("");
  });
});
