import fs from "fs";
import os from "os";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TestHandbookEmptyNote } from "../src/app/projects/[id]/tests/TestHandbookEmptyNote";
import { buildTestBugPrefill } from "../src/lib/test-handbook-prefill";
import { assertTestStepImage } from "../src/lib/test-handbook";
import { MAX_FILE_BYTES } from "../src/lib/uploads";
import type { Identity } from "../src/lib/types";

const tmpRoot = path.join(os.tmpdir(), `bugboard-tests-handbook-${process.pid}`);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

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
  const handbook = await import("../src/lib/test-handbook");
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
  const other = await services.createUser(admin, {
    username: "other",
    password: "secret1",
    role: "user",
  });
  const account = await services.createUser(admin, {
    username: "acct",
    password: "secret1",
    role: "admin",
  });
  const lead = await services.createUser(admin, {
    username: "lead",
    password: "secret1",
    role: "user",
  });
  const project = services.createProject(admin, { name: "测试手册", code: "THB" });
  services.addMember(admin, project.id, user.id);
  services.addMember(admin, project.id, other.id);
  services.addMember(admin, project.id, lead.id, "admin");
  const qa: Identity = { kind: "user", userId: user.id, role: "user", username: user.username };
  const peer: Identity = { kind: "user", userId: other.id, role: "user", username: other.username };
  const accountAdmin: Identity = {
    kind: "user",
    userId: account.id,
    role: "admin",
    username: account.username,
  };
  const projectAdmin: Identity = {
    kind: "user",
    userId: lead.id,
    role: "user",
    username: lead.username,
  };
  const key = services.createApiKey(admin, { name: "fixer", role: "admin" });
  const userKey = services.createApiKey(admin, {
    name: "qa-key",
    role: "user",
    projectIds: [project.id],
  });
  return {
    services,
    handbook,
    admin,
    qa,
    peer,
    accountAdmin,
    projectAdmin,
    project,
    rawKey: key.rawKey,
    userKey: userKey.rawKey,
  };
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

async function seed(ctx: Awaited<ReturnType<typeof setup>>) {
  ctx.handbook.createTestFlow(ctx.projectAdmin, ctx.project.id, "买断收销");
  const flowId = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].id;
  ctx.handbook.createTestStep(ctx.projectAdmin, ctx.project.id, flowId, {
    title: "入库",
    surface: "app",
    accountLabel: "manager01",
    action: "点到货入库",
    expected: "状态为待鉴定",
  });
  const view = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id);
  return { flowId, step: view.flows[0].steps[0] };
}

describe("project test handbook", () => {
  it("shows the empty page copy", () => {
    expect(renderToStaticMarkup(createElement(TestHandbookEmptyNote))).toContain("测试步骤还没写");
  });

  it("keeps each person's result private and lets a project admin edit steps", async () => {
    const ctx = await setup();
    expect(ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows).toEqual([]);
    expect(() => ctx.handbook.createTestFlow(ctx.qa, ctx.project.id, "不该建")).toThrow(
      "需要管理员权限"
    );
    expect(() => ctx.handbook.createTestFlow(ctx.accountAdmin, ctx.project.id, "也不该建")).toThrow(
      "需要管理员权限"
    );
    const { step } = await seed(ctx);
    expect(ctx.handbook.listTestHandbook(ctx.accountAdmin, ctx.project.id).flows[0].title).toBe(
      "买断收销"
    );
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, {
      status: "fail",
      actual: "按钮是灰的",
    });
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "pass" });
    const mine = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id);
    expect(mine.flows[0].steps[0].result).toMatchObject({
      status: "pass",
      actual: "按钮是灰的",
      bugId: null,
    });
    const theirs = ctx.handbook.listTestHandbook(ctx.peer, ctx.project.id);
    expect(theirs.flows[0].steps[0].result).toBeNull();
    expect(JSON.stringify(theirs)).not.toContain("按钮是灰的");
    expect(theirs.results).toEqual([]);

    const { PUT } = await import("../src/app/api/projects/[id]/test-steps/[stepId]/result/route");
    const denied = await PUT(
      request(
        "PUT",
        `http://test/api/projects/${ctx.project.id}/test-steps/${step.id}/result`,
        ctx.userKey,
        { status: "fail", actual: "不该写" }
      ),
      { params: Promise.resolve({ id: String(ctx.project.id), stepId: String(step.id) }) }
    );
    expect(denied.status).toBe(400);
    expect((await denied.json()).error).toBe("只有登录用户能保存测试结果");

    const { GET } = await import("../src/app/api/projects/[id]/tests/route");
    const listed = await GET(
      request("GET", `http://test/api/projects/${ctx.project.id}/tests`, ctx.rawKey),
      { params: Promise.resolve({ id: String(ctx.project.id) }) }
    );
    const body = await listed.json();
    expect(body.results).toEqual([]);
    expect(body.flows[0].steps[0].result).toBeNull();
    expect(body.flows[0].steps[0].changedAfterCheck).toBe(false);
  });

  it("lets an admin key edit steps, rejects a bad image, and keeps the previous image", async () => {
    const ctx = await setup();
    const { POST } = await import("../src/app/api/projects/[id]/test-flows/route");
    const created = await POST(
      request("POST", `http://test/api/projects/${ctx.project.id}/test-flows`, ctx.rawKey, {
        title: "会员零售",
      }),
      { params: Promise.resolve({ id: String(ctx.project.id) }) }
    );
    expect(created.status).toBe(201);
    const flowId = (await created.json()).flows[0].id as number;
    const { POST: addStep } = await import(
      "../src/app/api/projects/[id]/test-flows/[flowId]/steps/route"
    );
    const stepRes = await addStep(
      request(
        "POST",
        `http://test/api/projects/${ctx.project.id}/test-flows/${flowId}/steps`,
        ctx.userKey,
        { title: "开单", surface: "pc" }
      ),
      { params: Promise.resolve({ id: String(ctx.project.id), flowId: String(flowId) }) }
    );
    expect(stepRes.status).toBe(403);
    expect((await stepRes.json()).error).toBe("需要管理员权限");

    ctx.handbook.createTestStep(ctx.projectAdmin, ctx.project.id, flowId, {
      title: "开单",
      surface: "pc",
      action: "选会员",
      expected: "单号 XS-",
    });
    const first = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0];
    ctx.handbook.createTestStep(ctx.projectAdmin, ctx.project.id, flowId, {
      title: "收款",
      surface: "pc",
    });
    const second = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[1];
    ctx.handbook.reorderTestSteps(ctx.projectAdmin, ctx.project.id, flowId, [second.id, first.id]);
    const reordered = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps;
    expect(reordered.map((step) => step.title)).toEqual(["收款", "开单"]);

    ctx.handbook.saveTestStepImage(ctx.projectAdmin, ctx.project.id, first.id, {
      filename: "shot.png",
      buffer: png,
    });
    const withImage = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps.find(
      (step) => step.id === first.id
    );
    expect(withImage?.imageUrl).toContain(`/test-steps/${first.id}/image`);
    expect(() =>
      ctx.handbook.saveTestStepImage(ctx.projectAdmin, ctx.project.id, first.id, {
        filename: "note.pdf",
        buffer: Buffer.from("%PDF-1.4"),
      })
    ).toThrow("不支持的文件类型：.pdf");
    expect(() => assertTestStepImage("shot.png", MAX_FILE_BYTES + 1)).toThrow(
      "单文件不能超过 50MB"
    );
    const kept = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps.find(
      (step) => step.id === first.id
    );
    expect(kept?.imageUrl).toBe(withImage?.imageUrl);

    ctx.handbook.updateTestStep(ctx.projectAdmin, ctx.project.id, first.id, { title: "开单确认" });
    ctx.handbook.updateTestStep(ctx.projectAdmin, ctx.project.id, first.id, { title: "开单完成" });
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps.find(
        (step) => step.id === first.id
      )?.title
    ).toBe("开单完成");
  });

  it("links one bug when the step failed, and leaves that bug alone afterwards", async () => {
    const ctx = await setup();
    const { step } = await seed(ctx);
    const before = ctx.services.listBugs(ctx.admin, ctx.project.id).length;
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, {
      status: "fail",
      actual: "没有单号",
    });
    expect(ctx.services.listBugs(ctx.admin, ctx.project.id)).toHaveLength(before);

    const prefill = buildTestBugPrefill({
      surface: "app",
      accountLabel: "manager01",
      flowTitle: "买断收销",
      stepPosition: step.position,
      stepTitle: step.title,
      action: "点到货入库",
      expected: "状态为待鉴定",
      actual: "没有单号",
    });
    expect(prefill.title).toBe("入库");
    expect(prefill.priority).toBe("p2");
    expect(prefill.body).toContain("## 环境");
    expect(prefill.body).toContain("在 App 做");
    expect(prefill.body).toContain("账号 manager01");
    expect(prefill.body).toContain("买断收销 第 1 步");
    expect(prefill.body).toContain("## 复现步骤\n点到货入库");
    expect(prefill.body).toContain("## 期望\n状态为待鉴定");
    expect(prefill.body).toContain("## 实际\n没有单号");

    const plain = ctx.services.createBug(ctx.qa, {
      projectId: ctx.project.id,
      title: "普通单",
    });
    expect(plain.reporter_type).toBe("user");
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].result?.bugId
    ).toBeNull();

    const linked = ctx.services.createBug(
      ctx.qa,
      {
        projectId: ctx.project.id,
        title: prefill.title,
        body: prefill.body,
        priority: "p2",
      },
      { testStepId: step.id }
    );
    expect(linked.reporter_id).toBe(ctx.qa.userId);
    expect(linked.title).toBe("入库");
    const after = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0];
    expect(after.result?.bugId).toBe(linked.id);
    expect(after.result?.publicId).toBe(linked.public_id);
    expect(() =>
      ctx.services.createBug(
        ctx.qa,
        { projectId: ctx.project.id, title: "第二张" },
        { testStepId: step.id }
      )
    ).toThrow("这一步已经挂了报障");
    expect(ctx.services.listBugs(ctx.admin, ctx.project.id).map((bug) => bug.title)).not.toContain(
      "第二张"
    );

    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "pass" });
    expect(ctx.services.getBug(ctx.admin, linked.id).status).toBe("pending");
    expect(ctx.services.getBug(ctx.admin, linked.id).title).toBe("入库");
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].result?.publicId
    ).toBe(linked.public_id);

    await new Promise((resolve) => setTimeout(resolve, 5));
    ctx.handbook.updateTestStep(ctx.projectAdmin, ctx.project.id, step.id, {
      action: "改成扫码入库",
    });
    const changed = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0];
    expect(changed.changedAfterCheck).toBe(true);
    expect(ctx.services.getBug(ctx.admin, linked.id).body).toBe(prefill.body);
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "pass" });
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].changedAfterCheck
    ).toBe(false);
    const flowId = ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].id;
    ctx.handbook.reorderTestSteps(ctx.projectAdmin, ctx.project.id, flowId, [step.id]);
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].changedAfterCheck
    ).toBe(false);

    ctx.services.deleteBug(ctx.admin, linked.id);
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "fail" });
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].result?.bugId
    ).toBeNull();
    const again = ctx.services.createBug(
      ctx.qa,
      { projectId: ctx.project.id, title: "再挂一张" },
      { testStepId: step.id }
    );
    expect(again.id).not.toBe(linked.id);

    expect(() =>
      ctx.services.createBug(
        ctx.peer,
        { projectId: ctx.project.id, title: "别人" },
        { testStepId: step.id }
      )
    ).toThrow("这一步现在不是不通过");
    expect(() =>
      ctx.services.createBug(
        ctx.admin,
        { projectId: ctx.project.id, title: "不存在" },
        { testStepId: 99999 }
      )
    ).toThrow("这一步已经没有了");

    const { POST } = await import("../src/app/api/projects/[id]/bugs/route");
    const rejected = await POST(
      request("POST", `http://test/api/projects/${ctx.project.id}/bugs`, ctx.rawKey, {
        title: "钥匙不能挂",
        stepId: step.id,
      }),
      { params: Promise.resolve({ id: String(ctx.project.id) }) }
    );
    expect(rejected.status).toBe(400);
    expect((await rejected.json()).error).toBe("只有登录用户能把报障挂到测试步骤上");
    expect(ctx.services.listBugs(ctx.admin, ctx.project.id).map((bug) => bug.title)).not.toContain(
      "钥匙不能挂"
    );

    const bugId = again.id;
    ctx.handbook.deleteTestStep(ctx.projectAdmin, ctx.project.id, step.id);
    expect(ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps).toEqual([]);
    expect(ctx.services.getBug(ctx.admin, bugId).title).toBe("再挂一张");

    ctx.handbook.deleteTestFlow(ctx.projectAdmin, ctx.project.id, flowId);
    expect(ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows).toEqual([]);
    expect(ctx.services.getBug(ctx.admin, bugId).id).toBe(bugId);
  });

  it("cuts the prefilled body from the steps and expected text before the actual result", () => {
    const prefill = buildTestBugPrefill({
      surface: "pc",
      accountLabel: "",
      flowTitle: "财务",
      stepPosition: 2,
      stepTitle: "对账",
      action: "操".repeat(12000),
      expected: "期".repeat(12000),
      actual: "实".repeat(100),
    });
    expect(prefill.body.length).toBeLessThanOrEqual(20000);
    expect(prefill.body.startsWith("## 环境\n在 PC 做\n财务 第 2 步")).toBe(true);
    expect(prefill.body).not.toContain("账号 ");
    expect(prefill.body.endsWith(`## 实际\n${"实".repeat(100)}`)).toBe(true);
  });

  it("clears an omitted actual only when an empty string is sent", async () => {
    const ctx = await setup();
    const { step } = await seed(ctx);
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, {
      status: "untested",
      actual: "先写一句",
    });
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "pass" });
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].result?.actual
    ).toBe("先写一句");
    ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "pass", actual: "" });
    expect(
      ctx.handbook.listTestHandbook(ctx.qa, ctx.project.id).flows[0].steps[0].result?.actual
    ).toBe("");
    expect(() => ctx.handbook.saveTestResult(ctx.qa, ctx.project.id, step.id, { status: "maybe" })).toThrow(
      "结果只能是未测、通过或不通过"
    );
  });
});
