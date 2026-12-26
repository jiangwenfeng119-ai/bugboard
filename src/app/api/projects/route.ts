import { NextRequest } from "next/server";
import { withAuth, json } from "@/lib/http";
import { handbooksByProject } from "@/lib/handbook";
import { documentsByProject } from "@/lib/project-documents";
import { environmentsByProject } from "@/lib/project-environments";
import { knowledgeCountByProject } from "@/lib/project-knowledge";
import { toPublicProject } from "@/lib/project-logo";
import { createProject, listProjects, openBugCountsByProject } from "@/lib/services";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return withAuth(req, async (identity) => {
    const projects = listProjects(identity);
    const openCounts = openBugCountsByProject(identity);
    const ids = projects.map((project) => project.id);
    const documents = documentsByProject(ids);
    const handbooks = handbooksByProject(ids);
    const environments = environmentsByProject(ids);
    const knowledgeCounts = knowledgeCountByProject(ids);
    return json({
      projects: projects.map((p) => ({
        ...toPublicProject(p),
        openCount: openCounts[p.id]?.open || 0,
        pendingCount: openCounts[p.id]?.pending || 0,
        awaitingConfirmCount: openCounts[p.id]?.awaitingConfirm || 0,
        needsInfoCount: openCounts[p.id]?.needsInfo || 0,
        environments: (environments[p.id] || []).map((env) => ({
          id: env.id,
          name: env.name,
          kind: env.kind,
          url: env.url,
          is_default: env.is_default,
        })),
        knowledgeCount: knowledgeCounts[p.id] || 0,
        documents: documents[p.id] || [],
        handbook: handbooks[p.id],
      })),
    });
  });
}

export async function POST(req: NextRequest) {
  return withAuth(req, async (identity) => {
    const body = await req.json();
    const project = createProject(identity, body);
    return json({ project: toPublicProject(project) }, 201);
  });
}
