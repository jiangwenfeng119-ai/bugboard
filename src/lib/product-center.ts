import { getHandbook } from "./handbook";
import type { HandbookDecision } from "./handbook-text";
import { computeProductFreshness } from "./product-freshness";
import { listProjectDocuments, type ProjectDocument } from "./project-documents";
import { profileFromRow, type ProjectProfile } from "./project-profile";
import { listConfirmedPractices, type ConfirmedPractice } from "./confirmed-practices";
import {
  listEnvironments,
  type ProjectEnvironment,
} from "./project-environments";
import { listKnowledge, type ProjectKnowledge } from "./project-knowledge";
import { canAccessProject } from "./permissions";
import { getProject } from "./services";
import { readCodeGraph } from "./code-graph-store";
import { listAskGaps, readFeatureMap } from "./ask-store";
import type { Identity } from "./types";

export type ProductCenterData = {
  project: {
    id: number;
    name: string;
    code: string;
    description: string;
    updated_at: string;
  };
  profile: ProjectProfile;
  environments: ProjectEnvironment[];
  documents: ProjectDocument[];
  handbook: {
    usage: string;
    boundaries: string;
    release_notes: string;
    decisions: HandbookDecision[];
    confirmedPractices: ConfirmedPractice[];
  };
  knowledge: ProjectKnowledge[];
  featureMap: { updatedAt: string } | null;
  featureMapBody: string;
  codeGraph: {
    sha: string;
    mirrorSha: string;
    nodes: number;
    edges: number;
    hasHtml: boolean;
    updatedAt: string;
  } | null;
  askGaps: { question: string; count: number }[];
  freshness: { staleNotes: string[] };
};

export function productOverview(identity: Identity, projectId: number): ProductCenterData {
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
  const project = getProject(identity, projectId);
  const handbook = getHandbook(projectId);
  const environments = listEnvironments(projectId);
  const documents = listProjectDocuments(identity, projectId);
  const confirmedPractices = listConfirmedPractices(projectId);
  const knowledge = listKnowledge({ projectId });
  const featureMap = readFeatureMap(identity, projectId);
  const featureMapBody = featureMap?.body || "";
  const codeGraphView = readCodeGraph(identity, projectId);
  const codeGraph = codeGraphView
    ? {
        sha: codeGraphView.sha,
        mirrorSha: codeGraphView.mirrorSha,
        nodes: codeGraphView.nodes,
        edges: codeGraphView.edges,
        hasHtml: codeGraphView.hasHtml,
        updatedAt: codeGraphView.updatedAt,
      }
    : null;
  const askGaps = listAskGaps(identity, projectId);
  const staleNotes = computeProductFreshness({
    project,
    usage: handbook.usage,
    documents,
    codeGraph,
  });
  return {
    project: {
      id: project.id,
      name: project.name,
      code: project.code,
      description: project.description,
      updated_at: project.updated_at,
    },
    profile: profileFromRow(project),
    environments,
    documents,
    handbook: {
      usage: handbook.usage,
      boundaries: handbook.boundaries,
      release_notes: handbook.release_notes,
      decisions: handbook.decisions,
      confirmedPractices,
    },
    knowledge,
    featureMap: featureMap ? { updatedAt: featureMap.updatedAt } : null,
    featureMapBody,
    codeGraph,
    askGaps,
    freshness: { staleNotes },
  };
}
