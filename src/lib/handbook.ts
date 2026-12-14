import { getDb, nowIso } from "./db";
import {
  CONFIRMED_HEADING,
  DECISION_HEADING,
  RELEASED_HEADING,
  appendHandbookEntries,
  decisionBoundaryLine,
} from "./handbook-memory";
import {
  emptyHandbook,
  type HandbookConclusion,
  type HandbookDecision,
  type ProjectHandbook,
} from "./handbook-text";
import {
  HANDBOOK_BOUNDARIES_MAX,
  HANDBOOK_RELEASE_MAX,
  HANDBOOK_USAGE_MAX,
} from "./limits";
import { canAccessProject, requirePermission } from "./permissions";
import type { ActorType, Identity } from "./types";

const SECTION_LIMITS = {
  usage: { max: HANDBOOK_USAGE_MAX, label: "现在怎么用" },
  boundaries: { max: HANDBOOK_BOUNDARIES_MAX, label: "给 Agent 的边界" },
  release_notes: { max: HANDBOOK_RELEASE_MAX, label: "验收与上线" },
} as const;

type SectionKey = keyof typeof SECTION_LIMITS;

type DecisionInsert = {
  projectId: number;
  bugId: number;
  sourceEventId: number;
  publicId: string;
  title: string;
  conclusion: HandbookConclusion;
  note: string;
  actorType: ActorType;
  actorId: number;
  actorLabel: string;
  createdAt: string;
};

export function getHandbook(projectId: number): ProjectHandbook {
  const books = handbooksByProject([projectId]);
  return books[projectId] || emptyHandbook();
}

export function handbooksByProject(projectIds: number[]) {
  const result: Record<number, ProjectHandbook> = {};
  for (const id of projectIds) result[id] = emptyHandbook();
  if (projectIds.length === 0) return result;
  const placeholders = projectIds.map(() => "?").join(",");
  const sections = getDb()
    .prepare(
      `SELECT project_id, usage, boundaries, release_notes
       FROM project_handbooks WHERE project_id IN (${placeholders})`
    )
    .all(...projectIds) as {
    project_id: number;
    usage: string;
    boundaries: string;
    release_notes: string;
  }[];
  for (const row of sections) {
    const book = result[row.project_id];
    if (!book) continue;
    book.usage = row.usage;
    book.boundaries = row.boundaries;
    book.release_notes = row.release_notes;
  }
  const decisions = getDb()
    .prepare(
      `SELECT id, project_id, bug_id, public_id, title, conclusion, note, actor_label, created_at
       FROM project_decisions
       WHERE project_id IN (${placeholders})
       ORDER BY created_at DESC, id DESC`
    )
    .all(...projectIds) as (HandbookDecision & { project_id: number })[];
  for (const row of decisions) {
    const book = result[row.project_id];
    if (!book) continue;
    book.decisions.push({
      id: row.id,
      bug_id: row.bug_id,
      public_id: row.public_id,
      title: row.title,
      conclusion: row.conclusion,
      note: row.note,
      actor_label: row.actor_label,
      created_at: row.created_at,
    });
  }
  return result;
}

export function updateHandbook(
  identity: Identity,
  projectId: number,
  body: Record<string, unknown>
) {
  if (!requirePermission(identity, "handbook.edit")) throw new Error("需要管理员权限");
  const project = getDb().prepare("SELECT id FROM projects WHERE id = ?").get(projectId);
  if (!project) throw new Error("项目不存在");
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");

  const keys = (Object.keys(SECTION_LIMITS) as SectionKey[]).filter(
    (key) => typeof body[key] === "string"
  );
  if (keys.length === 0) throw new Error("没有要保存的内容");

  const current = getHandbook(projectId);
  const next = {
    usage: current.usage,
    boundaries: current.boundaries,
    release_notes: current.release_notes,
  };
  for (const key of keys) {
    const text = (body[key] as string).trim();
    const rule = SECTION_LIMITS[key];
    if (text.length > rule.max) throw new Error(`${rule.label}不能超过 ${rule.max} 字`);
    next[key] = text;
  }

  getDb()
    .prepare(
      `INSERT INTO project_handbooks (project_id, usage, boundaries, release_notes, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         usage = excluded.usage,
         boundaries = excluded.boundaries,
         release_notes = excluded.release_notes,
         updated_at = excluded.updated_at`
    )
    .run(projectId, next.usage, next.boundaries, next.release_notes, nowIso());
  return getHandbook(projectId);
}

export function appendProjectMemory(
  projectId: number,
  section: "usage" | "release_notes",
  entries: { key: string; line: string }[]
) {
  if (entries.length === 0) return;
  const current = getHandbook(projectId);
  const heading = section === "usage" ? CONFIRMED_HEADING : RELEASED_HEADING;
  const max = SECTION_LIMITS[section].max;
  const next = appendHandbookEntries(current[section], heading, entries, max);
  if (next === current[section].trim()) return;
  const usage = section === "usage" ? next : current.usage;
  const releaseNotes = section === "release_notes" ? next : current.release_notes;
  getDb()
    .prepare(
      `INSERT INTO project_handbooks (project_id, usage, boundaries, release_notes, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         usage = excluded.usage,
         boundaries = excluded.boundaries,
         release_notes = excluded.release_notes,
         updated_at = excluded.updated_at`
    )
    .run(projectId, usage, current.boundaries, releaseNotes, nowIso());
}

export function recordProductDecision(input: DecisionInsert) {
  const label = input.actorLabel.trim() || "未知";
  getDb()
    .prepare(
      `INSERT INTO project_decisions (
         project_id, bug_id, source_event_id, public_id, title, conclusion, note,
         actor_type, actor_id, actor_label, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.projectId,
      input.bugId,
      input.sourceEventId,
      input.publicId,
      input.title,
      input.conclusion,
      input.note,
      input.actorType,
      input.actorId,
      label,
      input.createdAt
    );
  appendDecisionBoundary(input.projectId, {
    key: `${input.publicId} ${input.createdAt}`,
    line: decisionBoundaryLine({
      at: input.createdAt,
      publicId: input.publicId,
      title: input.title,
      conclusion: input.conclusion,
    }),
  });
}

function appendDecisionBoundary(projectId: number, entry: { key: string; line: string }) {
  const current = getHandbook(projectId);
  const next = appendHandbookEntries(
    current.boundaries,
    DECISION_HEADING,
    [entry],
    SECTION_LIMITS.boundaries.max
  );
  if (next === current.boundaries.trim()) return;
  getDb()
    .prepare(
      `INSERT INTO project_handbooks (project_id, usage, boundaries, release_notes, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         boundaries = excluded.boundaries,
         updated_at = excluded.updated_at`
    )
    .run(projectId, current.usage, next, current.release_notes, nowIso());
}
