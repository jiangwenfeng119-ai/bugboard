import fs from "fs";
import { NextRequest } from "next/server";
import { withAuth, error, json } from "@/lib/http";
import { PREVIEW_CHARS } from "@/lib/document-text-shared";
import { canExtractDocument, readDocumentText } from "@/lib/document-text";
import { readProjectDocument } from "@/lib/project-documents";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; docId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, docId } = await ctx.params;
    const file = readProjectDocument(identity, Number(id), Number(docId));
    if (!fs.existsSync(file.absolutePath)) return error("文件丢失", 404);
    const buf = fs.readFileSync(file.absolutePath);
    const readable = canExtractDocument(file.filename, file.mime);
    const read = readable
      ? await readDocumentText(file.filename, buf)
      : { text: "", unreadReason: "问答读不到正文。", zipFiles: [] as string[] };
    const full = read.text || "";
    return json({
      filename: file.filename,
      text: full.slice(0, PREVIEW_CHARS),
      truncated: full.length > PREVIEW_CHARS,
      unreadReason: read.unreadReason,
      zipFiles: read.zipFiles,
      download: `/api/projects/${id}/documents/${docId}`,
    });
  });
}
