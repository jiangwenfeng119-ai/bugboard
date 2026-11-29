import { NextRequest } from "next/server";
import { json, withAuth } from "@/lib/http";
import { deleteTestFlow, updateTestFlow } from "@/lib/test-handbook";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; flowId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, flowId } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    updateTestFlow(identity, Number(id), Number(flowId), body?.title);
    return json({ ok: true });
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; flowId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, flowId } = await ctx.params;
    deleteTestFlow(identity, Number(id), Number(flowId));
    return json({ ok: true });
  });
}
