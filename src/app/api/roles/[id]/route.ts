import { NextRequest } from "next/server";
import { deleteAccountRole, updateAccountRole } from "@/lib/account-roles";
import { withAuth, json } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const body = await req.json();
    const role = updateAccountRole(identity, id, {
      name: typeof body.name === "string" ? body.name : undefined,
      permissions: body.permissions,
    });
    return json({ role });
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    deleteAccountRole(identity, id);
    return json({ ok: true });
  });
}
