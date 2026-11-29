import { NextRequest } from "next/server";
import { json, withAuth } from "@/lib/http";
import { deleteTestStep, updateTestStep } from "@/lib/test-handbook";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; stepId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, stepId } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    updateTestStep(identity, Number(id), Number(stepId), body ?? {});
    return json({ ok: true });
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; stepId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, stepId } = await ctx.params;
    deleteTestStep(identity, Number(id), Number(stepId));
    return json({ ok: true });
  });
}
