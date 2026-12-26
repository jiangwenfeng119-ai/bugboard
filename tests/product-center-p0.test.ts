import fs from "fs";
import os from "os";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../src/lib/types";

const holder = vi.hoisted(() => ({ identity: null as Identity | null }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/projects/1/handbook",
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

vi.mock("../src/lib/session-guard", () => ({
  requireUser: async () => holder.identity,
}));

const tmpRoot = path.join(os.tmpdir(), `bugboard-product-p0-${process.pid}`);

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
  holder.identity = admin;
  const project = services.createProject(admin, {
    name: "产品中心项目",
    code: "PRD",
    description: "汇总产品的资料",
  });
  services.addMember(admin, project.id, owner.id, "admin");
  return { services, admin, project };
}

async function renderPage(projectId: number) {
  const { default: HandbookPage } = await import(
    "../src/app/projects/[id]/handbook/page"
  );
  const element = await HandbookPage({ params: Promise.resolve({ id: String(projectId) }) });
  return renderToStaticMarkup(element);
}

describe("product center P0", () => {
  it("renames the tab to 产品 while keeping the handbook route", () => {
    const tabs = fs.readFileSync(
      path.join(process.cwd(), "src/app/projects/[id]/ProjectTabs.tsx"),
      "utf8"
    );
    expect(tabs).toContain('label: "产品"');
    expect(tabs).toContain("${base}/handbook");
    expect(tabs).not.toContain('label: "手册"');
    const map = fs.readFileSync(
      path.join(process.cwd(), "src/app/projects/[id]/map/page.tsx"),
      "utf8"
    );
    expect(map).toContain("redirect(`/projects/${id}/handbook`)");
  });

  it("renders the four groups and hides blocks without data", async () => {
    const { project } = await setup();
    const html = await renderPage(project.id);
    expect(html).toContain("项目概况");
    expect(html).toContain("环境");
    expect(html).toContain("知识");
    expect(html).toContain("产品结构与质量");
    expect(html).toContain("现在怎么用");
    expect(html).toContain("给 Agent 的边界");
    expect(html).toContain("验收与上线");
    expect(html).toContain("功能地图");
    expect(html).not.toContain("代码图谱");
    expect(html).not.toContain("测试手册");
    expect(html).not.toContain("最近被判断为还没有的功能");
    expect(html).toContain("产品中心项目");
    expect(html).toContain("PRD");
  });

  it("shows freshness notes only when there is a warning", async () => {
    const { FreshnessBand } = await import(
      "../src/app/projects/[id]/handbook/ProductFreshness"
    );
    expect(renderToStaticMarkup(createElement(FreshnessBand, { notes: [] }))).toBe("");
    const band = renderToStaticMarkup(
      createElement(FreshnessBand, { notes: ["镜像落后于代码"] })
    );
    expect(band).toContain("镜像落后于代码");

    const { project } = await setup();
    const handbook = await import("../src/lib/handbook");
    const { HANDBOOK_USAGE_MAX } = await import("../src/lib/limits");
    const usage = "用".repeat(Math.ceil(HANDBOOK_USAGE_MAX * 0.9));
    handbook.updateHandbook(adminPlaceholder(), project.id, { usage });
    const html = await renderPage(project.id);
    expect(html).toContain("接近上限");
  });

  it("folds the code graph report into a three-section excerpt with a details full view", async () => {
    const { admin, project } = await setup();
    const graph = await import("../src/lib/code-graph-store");
    const report = [
      "## Summary",
      "摘要正文",
      "",
      "## God Nodes",
      "1. `getDb()` - 4 edges",
      "",
      "## Surprising Connections",
      "- a -> b",
      "",
      "## 额外章节",
      "FULL_REPORT_ONLY_MARKER",
    ].join("\n");
    graph.saveCodeGraph(admin, project.id, {
      sha: "abc1234abc",
      report,
      nodes: 10,
      edges: 12,
    });
    const testHandbook = await import("../src/lib/test-handbook");
    testHandbook.createTestFlow(admin, project.id, "登录");
    const html = await renderPage(project.id);
    expect(html).toContain("代码图谱");
    expect(html).toContain("摘要正文");
    expect(html).toContain("Surprising Connections");
    expect(html).toContain("<details");
    expect(html).toContain("展开全文");
    const detailsIndex = html.indexOf("<details");
    expect(detailsIndex).toBeGreaterThan(-1);
    expect(html.slice(0, detailsIndex)).not.toContain("FULL_REPORT_ONLY_MARKER");
    expect(html.slice(detailsIndex)).toContain("FULL_REPORT_ONLY_MARKER");
    expect(html).toContain("测试手册");
    expect(html).toContain(`/projects/${project.id}/tests`);
  });
});

function adminPlaceholder(): Identity {
  if (!holder.identity) throw new Error("identity not set");
  return holder.identity;
}
