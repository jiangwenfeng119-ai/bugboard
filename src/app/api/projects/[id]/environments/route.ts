import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import {
  createEnvironment,
  listEnvironments,
} from "@/lib/project-environments";
import { getProject } from "@/lib/services";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const project = getProject(identity, Number(id));
    return json({ environments: listEnvironments(project.id) });
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const body = await req.json();
    const environment = createEnvironment(identity, Number(id), body);
    return json({ environment }, 201);
  });
}
