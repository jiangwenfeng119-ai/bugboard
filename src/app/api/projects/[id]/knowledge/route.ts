import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import { listEnvironments } from "@/lib/project-environments";
import { canAccessProject } from "@/lib/permissions";
import { createKnowledge, listKnowledge } from "@/lib/project-knowledge";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const projectId = Number(id);
    if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
    const url = new URL(req.url);
    const knowledge = listKnowledge({
      projectId,
      category: url.searchParams.get("category") || undefined,
      q: url.searchParams.get("q") || undefined,
    });
    return json({ knowledge, environments: listEnvironments(projectId) });
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id } = await ctx.params;
    const body = await req.json();
    const knowledge = createKnowledge(identity, Number(id), body);
    return json({ knowledge }, 201);
  });
}
