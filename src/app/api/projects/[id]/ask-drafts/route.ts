import { NextRequest } from "next/server";
import { saveAskDraft } from "@/lib/ask-draft";
import { error, json, withAuth } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) return error("项目不存在", 404);
    const body = (await req.json().catch(() => null)) as {
      id?: unknown;
      threadId?: unknown;
      title?: unknown;
      body?: unknown;
      priority?: unknown;
      unsentQuestion?: unknown;
      asked?: unknown;
    } | null;
    if (!body || typeof body.threadId !== "string") return error("这次提问的编号无效");
    const draftId = body.id == null || body.id === "" ? null : Number(body.id);
    if (draftId != null && (!Number.isInteger(draftId) || draftId <= 0)) return error("这份草稿不存在");
    try {
      const draft = saveAskDraft(identity, projectId, {
        id: draftId,
        threadId: body.threadId,
        title: typeof body.title === "string" ? body.title : "",
        body: typeof body.body === "string" ? body.body : "",
        priority: typeof body.priority === "string" ? body.priority : "p2",
        unsentQuestion: typeof body.unsentQuestion === "string" ? body.unsentQuestion : "",
        asked: body.asked === true,
      });
      return json({ draft });
    } catch (err) {
      return error(err instanceof Error ? err.message : "草稿没有保存", 400);
    }
  });
}
