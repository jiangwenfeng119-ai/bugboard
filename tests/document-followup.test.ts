import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractDocumentText, readDocumentText, clearDocumentTextCacheForTests } from "../src/lib/document-text";
import { UNREADABLE_PDF } from "../src/lib/document-text-shared";
import { knowledgeDocumentConflictNotes } from "../src/lib/ask-core";
import { samplePdf } from "./pdf-fixture";

const tmpRoot = path.join(os.tmpdir(), `bugboard-docs-${process.pid}`);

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

function blankPdf() {
  return Buffer.from(
    `%PDF-1.1
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj
xref
0 4
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
trailer << /Size 4 /Root 1 0 R >>
startxref
190
%%EOF
`,
    "latin1"
  );
}

beforeEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
  process.env.DATA_DIR = tmpRoot;
  process.env.DB_PATH = path.join(tmpRoot, "db", "test.sqlite");
  process.env.UPLOADS_DIR = path.join(tmpRoot, "uploads");
  delete process.env.VISION_BASE_URL;
  delete process.env.VISION_API_KEY;
  clearDocumentTextCacheForTests();
});

afterEach(async () => {
  const { resetDbForTests } = await import("../src/lib/db");
  resetDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("document follow-up", () => {
  it("lists zip contents and reads inner markdown", async () => {
    const packed = zip([
      { name: "说明.md", data: Buffer.from("登录后先看项目列表") },
      { name: "setup.exe", data: Buffer.from("MZ") },
    ]);
    const text = await extractDocumentText("资料.zip", packed);
    expect(text).toContain("说明.md");
    expect(text).toContain("setup.exe");
    expect(text).toContain("登录后先看项目列表");
    expect(text).not.toContain("MZ");
  });

  it("reuses a cached excerpt for the same file bytes", async () => {
    const pdf = samplePdf("Need lives in the PDF");
    expect(await extractDocumentText("需求.pdf", pdf)).toContain("Need lives in the PDF");
    const { getDb } = await import("../src/lib/db");
    const cached = getDb().prepare("SELECT COUNT(*) AS c FROM document_extract_cache").get() as { c: number };
    expect(cached.c).toBe(1);
    expect(await extractDocumentText("需求.pdf", pdf)).toContain("Need lives in the PDF");
  });

  it("marks a scan-like pdf unreadable when vision is not configured", async () => {
    const read = await readDocumentText("扫描.pdf", blankPdf());
    expect(read.text).toBe("");
    expect(read.unreadReason).toBe(UNREADABLE_PDF);
  });

  it("flags a knowledge title that the uploaded document describes differently", () => {
    const note = knowledgeDocumentConflictNotes(
      "保存按钮怎么用",
      [
        {
          id: 1,
          category: "rule",
          title: "保存按钮",
          body: "保存按钮会立刻写入。",
          updated_at: "2026-12-01T00:00:00.000Z",
        },
      ],
      "保存按钮目前只存在本地草稿，不会立刻写入。"
    );
    expect(note).toContain("保存按钮");
    expect(note).toContain("以代码和当前界面为准");
  });
});
