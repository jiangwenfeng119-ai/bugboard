import { NextRequest } from "next/server";
import { json, withAuth } from "@/lib/http";
import { listTestHandbook } from "@/lib/test-handbook";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    return json(listTestHandbook(identity, Number(id)));
  });
}
