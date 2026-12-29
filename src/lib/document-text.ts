import path from "path";
import { extractDocx } from "../../mcp/docx";
import { extractPdf } from "../../mcp/pdf";
import { extractXlsx } from "../../mcp/xlsx";
import { isAskReadableDocument } from "./document-text-shared";

export { isAskReadableDocument };

const MAX_EXTRACT_BYTES = 8_000_000;

export async function extractDocumentText(filename: string, buffer: Buffer) {
  if (buffer.length > MAX_EXTRACT_BYTES) return "";
  const ext = path.extname(filename).toLowerCase();
  try {
    if (ext === ".docx") return extractDocx(buffer).text.trim();
    if (ext === ".pdf") return (await extractPdf(buffer)).text.trim();
    if (ext === ".xlsx") return extractXlsx(buffer).text.trim();
    if (ext === ".md" || ext === ".txt" || ext === ".csv" || ext === ".log" || ext === ".json") {
      return buffer.toString("utf8").trim();
    }
  } catch {
    return "";
  }
  return "";
}

export function canExtractDocument(filename: string, mime = "") {
  if (isAskReadableDocument(filename)) return true;
  return mime.startsWith("text/");
}
