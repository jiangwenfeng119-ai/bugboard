import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Identity } from "../src/lib/types";

const tmpRoot = path.join(os.tmpdir(), `bugboard-product-p2-${process.pid}`);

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

function zip(entries: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const method = entry.deflate ? 8 : 0;
    const data = entry.deflate ? zlib.deflateRawSync(entry.data) : entry.data;
    const crc = zlib.crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const localFull = Buffer.concat([local, name, data]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    locals.push(localFull);
    offset += localFull.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

const DOC_XML = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>需求写在产品文档里</w:t></w:r></w:p>
  </w:body>
</w:document>`;

function sampleDocx() {
  return zip([{ name: "word/document.xml", data: Buffer.from(DOC_XML), deflate: true }]);
}

describe("product center p2", () => {
  it("searches knowledge, decisions, handbook text, and bug titles with LIKE escaping", async () => {
    const { services, admin, qa, project } = await setupProject();
    const { createKnowledge } = await import("../src/lib/project-knowledge");
    const { updateHandbook } = await import("../src/lib/handbook");
    const { searchProduct } = await import("../src/lib/product-center");
    const { NextRequest } = await import("next/server");

    createKnowledge(admin, project.id, {
      category: "rule",
      title: "账单不能改",
      body: "金额按 45% 计",
    });
    updateHandbook(admin, project.id, { usage: "入口在账单页。" });
    const bug = services.createBug(qa, { projectId: project.id, title: "账单导出失败" });
    services.transitionBug(admin, bug.id, "request_product", "现在没有导出");
    services.transitionBug(admin, bug.id, "accept_product", "做账单导出");

    const hits = await searchProduct(admin, project.id, "账单");
    expect(hits.hits.some((hit) => hit.kind === "knowledge" && hit.title === "账单不能改")).toBe(
      true
    );
    expect(hits.hits.some((hit) => hit.kind === "handbook" && hit.title === "现在怎么用")).toBe(
      true
    );
    expect(hits.hits.some((hit) => hit.kind === "bug" && hit.title.includes(bug.public_id))).toBe(
      true
    );
    expect(hits.hits.some((hit) => hit.kind === "decision")).toBe(true);

    expect((await searchProduct(admin, project.id, "45%_")).hits).toEqual([]);
    expect((await searchProduct(admin, project.id, "  ")).hits).toEqual([]);
    const bodyHit = services.createBug(qa, {
      projectId: project.id,
      title: "页面空白",
      body: "导出按钮点了没有反应",
    });
    expect(
      (await searchProduct(admin, project.id, "没有反应")).hits.some(
        (hit) => hit.kind === "bug" && hit.id === bodyHit.id
      )
    ).toBe(true);

    const outsiderUser = await services.createUser(admin, {
      username: "outsider",
      password: "secret1",
      role: "user",
    });
    const outsider: Identity = {
      kind: "user",
      userId: outsiderUser.id,
      role: "user",
      username: outsiderUser.username,
    };
    await expect(searchProduct(outsider, project.id, "账单")).rejects.toThrow("无权访问该项目");

    const userKey = services.createApiKey(admin, {
      name: "qa",
      role: "user",
      projectIds: [project.id],
    });
    const route = await import("../src/app/api/projects/[id]/product-search/route");
    const res = await route.GET(
      new NextRequest(`http://test/api/projects/${project.id}/product-search?q=账单`, {
        headers: { authorization: `Bearer ${userKey.rawKey}` },
      }),
      { params: Promise.resolve({ id: String(project.id) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hits.length).toBeGreaterThan(0);
  });

  it("reads uploaded docx into the ask document excerpt and treats it as readable", async () => {
    const { admin, project } = await setupProject();
    const { addProjectDocuments } = await import("../src/lib/project-documents");
    const { projectDocumentExcerpt } = await import("../src/lib/ask-store");
    const { computeProductFreshness } = await import("../src/lib/product-freshness");

    addProjectDocuments(admin, project.id, "docs", [
      {
        filename: "需求.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: sampleDocx(),
      },
    ]);
    expect(await projectDocumentExcerpt(project.id)).toContain("需求写在产品文档里");
    expect(
      computeProductFreshness({
        project: { id: project.id, github_url: "" },
        usage: "",
        documents: [{ filename: "需求.docx" } as never],
        codeGraph: null,
      })
    ).toEqual([]);
    expect(
      computeProductFreshness({
        project: { id: project.id, github_url: "" },
        usage: "",
        documents: [{ filename: "scan.png" } as never],
        codeGraph: null,
      })
    ).toContain("上传的文档里没有 .md、.txt、.docx、.pdf、.xlsx 或 .zip，问答读不到它们的正文。");
  });

  it("reads uploaded pdf into the ask document excerpt", async () => {
    const { admin, project } = await setupProject();
    const { addProjectDocuments } = await import("../src/lib/project-documents");
    const { projectDocumentExcerpt } = await import("../src/lib/ask-store");
    const { computeProductFreshness } = await import("../src/lib/product-freshness");
    const { samplePdf } = await import("./pdf-fixture");

    addProjectDocuments(admin, project.id, "docs", [
      {
        filename: "需求.pdf",
        mime: "application/pdf",
        buffer: samplePdf("Need lives in the PDF"),
      },
    ]);
    expect(await projectDocumentExcerpt(project.id)).toContain("Need lives in the PDF");
    expect(
      computeProductFreshness({
        project: { id: project.id, github_url: "" },
        usage: "",
        documents: [{ filename: "需求.pdf" } as never],
        codeGraph: null,
      })
    ).toEqual([]);
    const { searchProduct } = await import("../src/lib/product-center");
    expect(
      (await searchProduct(admin, project.id, "Need lives")).hits.some(
        (hit) => hit.kind === "document" && hit.title.includes("需求.pdf")
      )
    ).toBe(true);
  });

  it("links knowledge file refs back to the code graph report", async () => {
    const { knowledgeRelatedToGraph } = await import("../src/lib/product-center");
    const related = knowledgeRelatedToGraph(
      [
        {
          id: 1,
          project_id: 1,
          category: "rule",
          title: "账单不能改",
          body: "看 src/lib/billing.ts",
          source_kind: "manual",
          source_id: null,
          source_label: "",
          file_refs: ["src/lib/billing.ts"],
          actor_type: null,
          actor_id: null,
          actor_label: "",
          created_at: "",
          updated_at: "",
        },
        {
          id: 2,
          project_id: 1,
          category: "faq",
          title: "无关",
          body: "没有路径",
          source_kind: "manual",
          source_id: null,
          source_label: "",
          file_refs: ["src/lib/other.ts"],
          actor_type: null,
          actor_id: null,
          actor_label: "",
          created_at: "",
          updated_at: "",
        },
      ],
      "## God Nodes\n`src/lib/billing.ts`"
    );
    expect(related.map((item) => item.id)).toEqual([1]);
    const fromHtml = knowledgeRelatedToGraph(
      [
        {
          id: 3,
          project_id: 1,
          category: "rule",
          title: "建站内容块",
          body: "看 src/lib/blocks.ts",
          source_kind: "manual",
          source_id: null,
          source_label: "",
          file_refs: ["src/lib/blocks.ts"],
          actor_type: null,
          actor_id: null,
          actor_label: "",
          created_at: "",
          updated_at: "",
        },
      ],
      "## Graph Report\n没有点文件\n<html>src/lib/blocks.ts</html>"
    );
    expect(fromHtml.map((item) => item.id)).toEqual([3]);
  });

  it("adds released practices to the ask prompt only when present", async () => {
    const { buildAskPrompt } = await import("../src/lib/ask-core");
    const base = {
      projectName: "门店",
      code: "BRANDO",
      branch: "main",
      techStack: "",
      notes: "",
      question: "积分入口在哪",
    };
    const plain = buildAskPrompt(base);
    expect(buildAskPrompt({ ...base, releasedPractices: [] })).toBe(plain);
    const withReleased = buildAskPrompt({
      ...base,
      releasedPractices: [
        {
          bug_id: 3,
          public_id: "APP261201003",
          title: "修好了",
          released_at: "2026-12-01T00:00:00.000Z",
          line: "2026-12-01 APP261201003 修好了",
        },
      ],
    });
    expect(withReleased).toContain("已发布（由成功发布记录汇总");
    expect(withReleased).toContain("APP261201003");
  });
});

async function setupProject() {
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
  const project = services.createProject(admin, { name: "做法项目", code: "CFP" });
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
