import { NextRequest } from "next/server";
import { json, withAuth } from "@/lib/http";
import { createTestFlow, listTestHandbook } from "@/lib/test-handbook";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    createTestFlow(identity, Number(id), body?.title);
    return json(listTestHandbook(identity, Number(id)), 201);
  });
}
