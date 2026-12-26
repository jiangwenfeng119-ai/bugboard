import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import { productOverview } from "@/lib/product-center";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    return json(productOverview(identity, Number(id)));
  });
}
