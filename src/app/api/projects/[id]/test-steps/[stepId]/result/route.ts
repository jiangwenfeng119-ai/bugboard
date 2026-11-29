import { NextRequest } from "next/server";
import { json, withAuth } from "@/lib/http";
import { saveTestResult } from "@/lib/test-handbook";

export const runtime = "nodejs";

export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; stepId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, stepId } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const input: { status?: unknown; actual?: unknown } = { status: body?.status };
    if (body && typeof body === "object" && "actual" in body) input.actual = body.actual;
    saveTestResult(identity, Number(id), Number(stepId), input);
    return json({ ok: true });
  });
}
