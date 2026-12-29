import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractPdf } from "../mcp/pdf";
import { extractXlsx } from "../mcp/xlsx";
import { extractDocumentText } from "../src/lib/document-text";
import { refreshStoredProductCopy } from "../src/lib/product-copy";
import { samplePdf } from "./pdf-fixture";

const tmpRoot = path.join(os.tmpdir(), `bugboard-doctext-${process.pid}`);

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

function zip(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = entry.data;
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const localFull = Buffer.concat([local, name, data]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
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

describe("document text extraction", () => {
  it("reads uncompressed and flate pdf text", async () => {
    expect((await extractPdf(samplePdf("Need lives in the PDF"))).text).toContain(
      "Need lives in the PDF"
    );
    expect((await extractPdf(samplePdf("Compressed PDF text", true))).text).toContain(
      "Compressed PDF text"
    );
    expect(await extractDocumentText("需求.pdf", samplePdf("Need lives in the PDF"))).toContain(
      "Need lives in the PDF"
    );
  });

  it("reads a production-style compressed CID pdf when the sample is present", async () => {
    const fs = await import("fs");
    const sample = "/tmp/bugboard-extract-check/sample.pdf";
    if (!fs.existsSync(sample)) return;
    const text = (await extractPdf(fs.readFileSync(sample))).text;
    expect(text).toContain("安全测试报告");
    expect(text).toContain("testoa.dic.com.cn");
  });

  it("reads xlsx shared strings", async () => {
    const xlsx = zip([
      {
        name: "xl/sharedStrings.xml",
        data: Buffer.from(
          `<?xml version="1.0"?><sst><si><t>账单不能改</t></si><si><t>导出失败</t></si></sst>`
        ),
      },
    ]);
    expect(extractXlsx(xlsx).text).toContain("账单不能改");
    expect(await extractDocumentText("表.xlsx", xlsx)).toContain("导出失败");
  });
});

describe("stored product copy", () => {
  it("rewrites outdated handbook and knowledge wording", async () => {
    const fs = await import("fs");
    const os = await import("os");
    const path = await import("path");
    const tmpRoot = path.join(os.tmpdir(), `bugboard-copy-${process.pid}`);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    process.env.DATA_DIR = tmpRoot;
    process.env.DB_PATH = path.join(tmpRoot, "db", "test.sqlite");
    process.env.UPLOADS_DIR = path.join(tmpRoot, "uploads");
    const { getDb, resetDbForTests } = await import("../src/lib/db");
    const db = getDb();
    db.prepare(
      `INSERT INTO projects (name, slug, code, created_at, updated_at)
       VALUES ('做法', 'copy', 'COPY', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`
    ).run();
    const projectId = Number(
      (db.prepare("SELECT id FROM projects WHERE code = 'COPY'").get() as { id: number }).id
    );
    db.prepare(
      `INSERT INTO project_handbooks (project_id, usage, boundaries, release_notes, updated_at)
       VALUES (?, ?, '', '', '2026-12-01T00:00:00.000Z')`
    ).run(
      projectId,
      "登录后打开 **项目**，点项目名进入 **报障**。页顶可以切换项目。分区是：报障、走查、汇总、手册、成员（账号管理员才有）、变更。\n**手册** 就是这一页。"
    );
    db.prepare(
      `INSERT INTO project_knowledge (
         project_id, category, title, body, source_kind, source_id, source_label,
         file_refs, actor_type, actor_id, actor_label, created_at, updated_at
       ) VALUES (?, 'flow', '报障前问答与叫醒分派机制', ?, 'manual', NULL, '', '[]', NULL, NULL, '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`
    ).run(projectId, "回答依据当前默认分支源码镜像与项目文档。");
    refreshStoredProductCopy(db, "2026-12-29T00:00:00.000Z");
    const usage = (
      db.prepare("SELECT usage FROM project_handbooks WHERE project_id = ?").get(projectId) as {
        usage: string;
      }
    ).usage;
    expect(usage).toContain("进入 **工作**");
    expect(usage).toContain("**产品** 就是这一页");
    expect(usage).not.toContain("源码镜像");
    const originalBody = (
      db.prepare("SELECT body FROM project_knowledge WHERE project_id = ?").get(projectId) as {
        body: string;
      }
    ).body;
    expect(originalBody).toContain("项目代码");
    expect(originalBody).not.toContain("源码镜像");
    db.prepare("UPDATE project_knowledge SET title = ? WHERE project_id = ?").run(
      "产品中心产品页四节和知识条目分别谁来写？",
      projectId
    );
    db.prepare("UPDATE project_knowledge SET body = ? WHERE project_id = ?").run(
      "产品决定在点可以做或不做成功时自动追加到手册。打开手册，能看到功能地图。",
      projectId
    );
    db.prepare("UPDATE project_handbooks SET boundaries = ? WHERE project_id = ?").run(
      "先读本手册。不要写这一份手册。说明、报障、提交和手册里不要写密码。",
      projectId
    );
    refreshStoredProductCopy(db, "2026-12-29T01:00:00.000Z");
    const rewrittenTitle = (
      db.prepare("SELECT title FROM project_knowledge WHERE project_id = ?").get(projectId) as {
        title: string;
      }
    ).title;
    const rewrittenBody = (
      db.prepare("SELECT body FROM project_knowledge WHERE project_id = ?").get(projectId) as {
        body: string;
      }
    ).body;
    const boundaries = (
      db.prepare("SELECT boundaries FROM project_handbooks WHERE project_id = ?").get(projectId) as {
        boundaries: string;
      }
    ).boundaries;
    expect(rewrittenTitle).toBe("产品页四节和知识条目分别谁来写？");
    expect(rewrittenBody).toContain("自动追加到产品页");
    expect(rewrittenBody).toContain("打开产品页");
    expect(boundaries).toContain("先读本产品页");
    expect(boundaries).toContain("不要写这一份产品页");
    expect(boundaries).toContain("提交和产品页里");
    resetDbForTests();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
});
