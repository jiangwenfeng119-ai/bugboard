import { NextRequest } from "next/server";
import { json, withAuth } from "@/lib/http";
import { reorderTestSteps } from "@/lib/test-handbook";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; flowId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, flowId } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    reorderTestSteps(identity, Number(id), Number(flowId), body?.ids);
    return json({ ok: true });
  });
}
