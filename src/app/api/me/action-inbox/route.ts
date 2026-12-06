import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import { listActionInbox } from "@/lib/services";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return withAuth(req, async (identity) => json(listActionInbox(identity)));
}
