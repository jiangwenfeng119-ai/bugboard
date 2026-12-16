import { NextRequest } from "next/server";
import { endAskDraft } from "@/lib/ask-draft";
import { error, json, withAuth } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; draftId: string }> }) {
  return withAuth(req, async (identity) => {
    const { id, draftId } = await ctx.params;
    const projectId = Number(id);
    const draft = Number(draftId);
    if (!Number.isInteger(projectId) || projectId <= 0) return error("项目不存在", 404);
    if (!Number.isInteger(draft) || draft <= 0) return error("这份草稿不存在", 404);
    try {
      return json({ draft: endAskDraft(identity, projectId, draft) });
    } catch (err) {
      return error(err instanceof Error ? err.message : "这份草稿已经结束", 400);
    }
  });
}
