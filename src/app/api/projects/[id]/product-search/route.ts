import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import { searchProduct } from "@/lib/product-center";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const q = new URL(req.url).searchParams.get("q") || "";
    return json(await searchProduct(identity, Number(id), q));
  });
}
