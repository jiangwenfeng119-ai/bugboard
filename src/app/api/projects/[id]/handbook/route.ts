import { NextRequest } from "next/server";
import { updateHandbook } from "@/lib/handbook";
import { json, withAuth } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new Error("没有要保存的内容");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("没有要保存的内容");
    }
    const handbook = updateHandbook(identity, Number(id), body as Record<string, unknown>);
    return json({ handbook });
  });
}
