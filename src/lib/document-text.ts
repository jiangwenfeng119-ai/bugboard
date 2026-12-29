import { createHash } from "crypto";
import path from "path";
import { extractDocx } from "../../mcp/docx";
import { extractPdf } from "../../mcp/pdf";
import { extractXlsx } from "../../mcp/xlsx";
import { listZipFiles, readZipFile } from "../../mcp/zip-safe";
import { getDb, nowIso } from "./db";
import {
  isAskReadableDocument,
  UNREADABLE_FILE,
  UNREADABLE_PDF,
} from "./document-text-shared";
import { visionConfigured } from "./vision";

export { isAskReadableDocument };

const MAX_EXTRACT_BYTES = 8_000_000;
const EXTRACT_STAMP = "v2";
const memoryCache = new Map<string, string>();

export type DocumentRead = {
  text: string;
  unreadReason: string;
  zipFiles: string[];
};

function cacheKey(filename: string, buffer: Buffer) {
  return createHash("sha256")
    .update(EXTRACT_STAMP)
    .update(visionConfigured() ? "ocr1" : "ocr0")
    .update(filename.toLowerCase())
    .update(buffer)
    .digest("hex");
}

function parseCached(raw: string): DocumentRead | null {
  try {
    const data = JSON.parse(raw) as DocumentRead;
    if (typeof data.text !== "string") return null;
    return {
      text: data.text,
      unreadReason: typeof data.unreadReason === "string" ? data.unreadReason : "",
      zipFiles: Array.isArray(data.zipFiles) ? data.zipFiles.map(String) : [],
    };
  } catch {
    return { text: raw, unreadReason: "", zipFiles: [] };
  }
}

function readCache(key: string) {
  const hit = memoryCache.get(key);
  if (hit != null) return parseCached(hit);
  try {
    const row = getDb()
      .prepare("SELECT text FROM document_extract_cache WHERE content_hash = ?")
      .get(key) as { text: string } | undefined;
    if (!row) return null;
    memoryCache.set(key, row.text);
    return parseCached(row.text);
  } catch {
    return null;
  }
}

function writeCache(key: string, filename: string, text: string) {
  memoryCache.set(key, text);
  try {
    getDb()
      .prepare(
        `INSERT INTO document_extract_cache (content_hash, filename, text, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(content_hash) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`
      )
      .run(key, filename, text, nowIso());
  } catch {
    // 测试或尚未打开库时只留在内存里
  }
}

async function readPdf(buffer: Buffer) {
  const text = (await extractPdf(buffer)).text.trim();
  if (text) return { text, unreadReason: "" };
  if (!visionConfigured()) return { text: "", unreadReason: UNREADABLE_PDF };
  try {
    const { ocrPdfPages } = await import("./pdf-ocr");
    const ocr = await ocrPdfPages(buffer);
    if (ocr) return { text: ocr, unreadReason: "" };
  } catch {
    // 识字失败就标明读不到
  }
  return { text: "", unreadReason: UNREADABLE_PDF };
}

const INNER_READABLE = /\.(md|txt|docx|pdf|xlsx)$/i;

async function readZip(buffer: Buffer): Promise<DocumentRead> {
  const listed = listZipFiles(buffer);
  const zipFiles = listed.map((file) => file.name);
  const parts = [`压缩包内文件：\n${zipFiles.map((name) => `- ${name}`).join("\n")}`];
  let extracted = 0;
  for (const file of listed) {
    if (extracted >= 20) break;
    if (!INNER_READABLE.test(file.name)) continue;
    const inner = readZipFile(buffer, file.name);
    if (!inner) continue;
    const read = await readDocument(file.name, inner, false);
    if (!read.text) continue;
    parts.push(`文件 ${file.name}：\n${read.text}`);
    extracted += 1;
  }
  return { text: parts.join("\n\n").trim(), unreadReason: "", zipFiles };
}

async function readDocument(filename: string, buffer: Buffer, useCache: boolean): Promise<DocumentRead> {
  if (buffer.length > MAX_EXTRACT_BYTES) {
    return { text: "", unreadReason: UNREADABLE_FILE, zipFiles: [] };
  }
  const key = cacheKey(filename, buffer);
  if (useCache) {
    const cached = readCache(key);
    if (cached) return cached;
  }
  const ext = path.extname(filename).toLowerCase();
  let result: DocumentRead = { text: "", unreadReason: "", zipFiles: [] };
  try {
    if (ext === ".docx") result.text = extractDocx(buffer).text.trim();
    else if (ext === ".pdf") result = { ...(await readPdf(buffer)), zipFiles: [] };
    else if (ext === ".xlsx") result.text = extractXlsx(buffer).text.trim();
    else if (ext === ".zip") result = await readZip(buffer);
    else if (ext === ".md" || ext === ".txt" || ext === ".csv" || ext === ".log" || ext === ".json") {
      result.text = buffer.toString("utf8").trim();
    }
  } catch {
    result = { text: "", unreadReason: UNREADABLE_FILE, zipFiles: [] };
  }
  if (!result.text && !result.unreadReason) result.unreadReason = UNREADABLE_FILE;
  if (useCache && (result.text || result.zipFiles.length)) {
    writeCache(key, filename, JSON.stringify(result));
  }
  return result;
}

export async function readDocumentText(filename: string, buffer: Buffer) {
  return readDocument(filename, buffer, true);
}

export async function extractDocumentText(filename: string, buffer: Buffer) {
  const read = await readDocumentText(filename, buffer);
  return read.text;
}

export function canExtractDocument(filename: string, mime = "") {
  if (isAskReadableDocument(filename)) return true;
  return mime.startsWith("text/");
}

export function clearDocumentTextCacheForTests() {
  memoryCache.clear();
}
