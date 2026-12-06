import { NextRequest } from "next/server";
import { listAccountRoles, createAccountRole } from "@/lib/account-roles";
import { requireAnyPermission } from "@/lib/permissions";
import { withAuth, json } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return withAuth(req, async (identity) => {
    requireAnyPermission(identity, ["users.manage", "users.appoint_superadmin"]);
    return json({ roles: listAccountRoles() });
  });
}

export async function POST(req: NextRequest) {
  return withAuth(req, async (identity) => {
    const body = await req.json();
    const role = createAccountRole(identity, typeof body.name === "string" ? body.name : "");
    return json({ role }, 201);
  });
}
