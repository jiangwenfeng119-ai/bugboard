import fs from "fs";
import { getHandbook } from "./handbook";
import type { HandbookDecision } from "./handbook-text";
import { computeProductFreshness } from "./product-freshness";
import { canExtractDocument, readDocumentText } from "./document-text";
import { listProjectDocuments, type ProjectDocument } from "./project-documents";
import { absoluteAttachmentPath } from "./uploads";
import { profileFromRow, type ProjectProfile } from "./project-profile";
import { listConfirmedPractices, type ConfirmedPractice } from "./confirmed-practices";
import {
  listEnvironments,
  type ProjectEnvironment,
} from "./project-environments";
import { listKnowledge, type ProjectKnowledge } from "./project-knowledge";
import { canAccessProject } from "./permissions";
import { listReleasedPractices, type ReleasedPractice } from "./released-practices";
import { getDb } from "./db";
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
    releasedPractices: ReleasedPractice[];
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
  const releasedPractices = listReleasedPractices(projectId);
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
    releaseNotes: handbook.release_notes,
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
      releasedPractices,
    },
    knowledge,
    featureMap: featureMap ? { updatedAt: featureMap.updatedAt } : null,
    featureMapBody,
    codeGraph,
    askGaps,
    freshness: { staleNotes },
  };
}

export type ProductSearchHit = {
  kind: "knowledge" | "decision" | "handbook" | "bug" | "document";
  id: number;
  title: string;
  excerpt: string;
  href: string;
};

const SEARCH_LIMIT = 20;
const HANDBOOK_FIELDS = [
  { field: "usage" as const, title: "现在怎么用", href: "#usage" },
  { field: "boundaries" as const, title: "给 Agent 的边界", href: "#boundaries" },
  { field: "release_notes" as const, title: "验收与上线", href: "#release-notes" },
];

function sqlLike(raw: string) {
  return `%${raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function excerptOf(text: string, q: string) {
  const source = text.replace(/\s+/g, " ").trim();
  if (!source) return "";
  const at = source.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return source.slice(0, 160);
  const start = Math.max(0, at - 40);
  return `${start > 0 ? "…" : ""}${source.slice(start, start + 160)}${
    start + 160 < source.length ? "…" : ""
  }`;
}

export async function searchProduct(identity: Identity, projectId: number, raw: string) {
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
  const q = raw.trim().slice(0, 80);
  if (!q) return { q: "", hits: [] as ProductSearchHit[] };
  const pattern = sqlLike(q);
  const db = getDb();
  const hits: ProductSearchHit[] = [];

  const knowledge = db
    .prepare(
      `SELECT id, title, body FROM project_knowledge
       WHERE project_id = ?
         AND (
           LOWER(title) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(body) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(file_refs) LIKE LOWER(?) ESCAPE '\\'
         )
       ORDER BY id DESC LIMIT ?`
    )
    .all(projectId, pattern, pattern, pattern, SEARCH_LIMIT) as { id: number; title: string; body: string }[];
  for (const row of knowledge) {
    hits.push({
      kind: "knowledge",
      id: row.id,
      title: row.title,
      excerpt: excerptOf(row.body, q),
      href: `#knowledge-${row.id}`,
    });
  }

  const decisions = db
    .prepare(
      `SELECT id, bug_id, public_id, title, note FROM project_decisions
       WHERE project_id = ?
         AND (
           LOWER(title) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(note) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(public_id) LIKE LOWER(?) ESCAPE '\\'
         )
       ORDER BY id DESC LIMIT ?`
    )
    .all(projectId, pattern, pattern, pattern, SEARCH_LIMIT) as {
    id: number;
    bug_id: number | null;
    public_id: string;
    title: string;
    note: string;
  }[];
  for (const row of decisions) {
    hits.push({
      kind: "decision",
      id: row.id,
      title: `${row.public_id} ${row.title}`.trim(),
      excerpt: excerptOf(row.note, q),
      href: row.bug_id ? `/bugs/${row.bug_id}` : "#decisions",
    });
  }

  const handbook = getHandbook(projectId);
  for (const item of HANDBOOK_FIELDS) {
    const body = handbook[item.field] || "";
    if (!body.toLowerCase().includes(q.toLowerCase()) && !item.title.toLowerCase().includes(q.toLowerCase())) {
      continue;
    }
    hits.push({
      kind: "handbook",
      id: 0,
      title: item.title,
      excerpt: excerptOf(body, q),
      href: item.href,
    });
  }

  const bugs = db
    .prepare(
      `SELECT id, public_id, title, body FROM bugs
       WHERE project_id = ?
         AND (
           LOWER(title) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(public_id) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(body) LIKE LOWER(?) ESCAPE '\\'
         )
       ORDER BY id DESC LIMIT ?`
    )
    .all(projectId, pattern, pattern, pattern, SEARCH_LIMIT) as {
    id: number;
    public_id: string;
    title: string;
    body: string;
  }[];
  for (const row of bugs) {
    hits.push({
      kind: "bug",
      id: row.id,
      title: `${row.public_id} ${row.title}`.trim(),
      excerpt: excerptOf(row.body, q),
      href: `/bugs/${row.id}`,
    });
  }

  const documents = db
    .prepare(
      `SELECT id, kind, filename, mime, storage_path FROM project_documents
       WHERE project_id = ? ORDER BY id DESC`
    )
    .all(projectId) as {
    id: number;
    kind: string;
    filename: string;
    mime: string;
    storage_path: string;
  }[];
  let documentHits = 0;
  for (const row of documents) {
    if (documentHits >= SEARCH_LIMIT) break;
    const nameHit = row.filename.toLowerCase().includes(q.toLowerCase());
    let text = "";
    if (canExtractDocument(row.filename, row.mime)) {
      try {
        const read = await readDocumentText(
          row.filename,
          fs.readFileSync(absoluteAttachmentPath(row.storage_path))
        );
        text = read.text || read.unreadReason;
      } catch {
        text = "";
      }
    }
    if (!nameHit && !text.toLowerCase().includes(q.toLowerCase())) continue;
    hits.push({
      kind: "document",
      id: row.id,
      title: `${row.kind === "design" ? "设计稿" : "需求文档"} · ${row.filename}`,
      excerpt: excerptOf(text || row.filename, q),
      href: `/api/projects/${projectId}/documents/${row.id}`,
    });
    documentHits += 1;
  }

  return { q, hits };
}

export function knowledgeRelatedToGraph(
  knowledge: ProjectKnowledge[],
  graphBody: string
) {
  const body = graphBody || "";
  if (!body) return [];
  return knowledge.filter((item) =>
    item.file_refs.some((ref) => ref && body.includes(ref))
  );
}
