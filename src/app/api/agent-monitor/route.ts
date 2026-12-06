import { NextRequest } from "next/server";
import { getAgentMonitor } from "@/lib/dispatch";
import { error, json, withAuth } from "@/lib/http";
import { hasPermission } from "@/lib/permissions";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return withAuth(req, async (identity) => {
    if (!hasPermission(identity, "dispatch.configure")) return error("需要管理员权限", 403);
    const monitor = await getAgentMonitor(identity);
    return json({ monitor });
  });
}
