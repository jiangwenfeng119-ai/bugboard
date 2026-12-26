import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import {
  deleteKnowledge,
  updateKnowledge,
} from "@/lib/project-knowledge";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; knowledgeId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, knowledgeId } = await ctx.params;
    const body = await req.json();
    const knowledge = updateKnowledge(
      identity,
      Number(id),
      Number(knowledgeId),
      body
    );
    return json({ knowledge });
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; knowledgeId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, knowledgeId } = await ctx.params;
    const knowledge = deleteKnowledge(identity, Number(id), Number(knowledgeId));
    return json({ knowledge });
  });
}
