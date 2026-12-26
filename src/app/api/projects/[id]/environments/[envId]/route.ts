import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import {
  deleteEnvironment,
  updateEnvironment,
} from "@/lib/project-environments";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; envId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, envId } = await ctx.params;
    const body = await req.json();
    const environment = updateEnvironment(
      identity,
      Number(id),
      Number(envId),
      body
    );
    return json({ environment });
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; envId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, envId } = await ctx.params;
    const environments = deleteEnvironment(identity, Number(id), Number(envId));
    return json({ environments });
  });
}
