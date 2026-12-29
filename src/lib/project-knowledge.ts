import { answerWithoutJudgment } from "./ask-core";
import { getDb, nowIso } from "./db";
import { canAccessProject, requirePermission } from "./permissions";
import type { Identity } from "./types";
import {
  KNOWLEDGE_CATEGORIES,
  KNOWLEDGE_CATEGORY_LABEL,
  KNOWLEDGE_CATEGORY_ORDER,
  USER_KNOWLEDGE_CATEGORIES,
  extractFileRefs,
  knowledgeForAskPrompt,
  knowledgeTerms,
  normalizeKnowledgeText,
  scoreKnowledgeItem,
  selectKnowledgeForAsk,
  type KnowledgeAskSelection,
  type KnowledgeCategory,
  type KnowledgeLite,
  type KnowledgeSourceKind,
  type ProjectKnowledge,
} from "./project-knowledge-shared";

export {
  KNOWLEDGE_CATEGORIES,
  KNOWLEDGE_CATEGORY_LABEL,
  KNOWLEDGE_CATEGORY_ORDER,
  USER_KNOWLEDGE_CATEGORIES,
  extractFileRefs,
  knowledgeForAskPrompt,
  knowledgeTerms,
  scoreKnowledgeItem,
  selectKnowledgeForAsk,
  type KnowledgeAskSelection,
  type KnowledgeCategory,
  type KnowledgeLite,
  type KnowledgeSourceKind,
  type ProjectKnowledge,
};

export type KnowledgeInput = {
  category?: unknown;
  title?: unknown;
  body?: unknown;
  sourceKind?: unknown;
  sourceId?: unknown;
  sourceLabel?: unknown;
  fromAskRunId?: unknown;
};

export type KnowledgePatch = {
  category?: unknown;
  title?: unknown;
  body?: unknown;
};

type KnowledgeRow = Omit<ProjectKnowledge, "file_refs"> & { file_refs: string };

function isKnowledgeCategory(value: unknown): value is KnowledgeCategory {
  return (
    value === "concept" ||
    value === "flow" ||
    value === "rule" ||
    value === "boundary" ||
    value === "faq" ||
    value === "history"
  );
}

function isUserKnowledgeCategory(value: unknown): value is KnowledgeCategory {
  return (
    value === "concept" ||
    value === "flow" ||
    value === "rule" ||
    value === "boundary" ||
    value === "faq"
  );
}

function text(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : value === undefined || value === null
      ? ""
      : String(value).trim();
}

function parseFileRefs(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function hydrate(row: KnowledgeRow): ProjectKnowledge {
  return { ...row, file_refs: parseFileRefs(row.file_refs) };
}

function assertProjectAccess(identity: Identity, projectId: number) {
  requirePermission(identity, "handbook.edit");
  const project = getDb().prepare("SELECT id FROM projects WHERE id = ?").get(projectId);
  if (!project) throw new Error("项目不存在");
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
}

function sqlLike(raw: string) {
  return `%${raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

export function listKnowledge(options: {
  projectId: number;
  category?: string;
  q?: string;
}): ProjectKnowledge[] {
  const where = ["project_id = ?"];
  const params: unknown[] = [options.projectId];
  const category = (options.category || "").trim();
  if (category) {
    if (!isKnowledgeCategory(category)) return [];
    where.push("category = ?");
    params.push(category);
  }
  const q = (options.q || "").trim();
  if (q) {
    const pattern = sqlLike(q);
    where.push("(LOWER(title) LIKE LOWER(?) ESCAPE '\\' OR LOWER(body) LIKE LOWER(?) ESCAPE '\\')");
    params.push(pattern, pattern);
  }
  const rows = getDb()
    .prepare(
      `SELECT * FROM project_knowledge
       WHERE ${where.join(" AND ")}
       ORDER BY CASE category
         WHEN 'concept' THEN 0 WHEN 'flow' THEN 1 WHEN 'rule' THEN 2
         WHEN 'boundary' THEN 3 WHEN 'faq' THEN 4 WHEN 'history' THEN 5
         ELSE 6 END, id ASC`
    )
    .all(...params) as KnowledgeRow[];
  return rows.map(hydrate);
}

export function knowledgeByProject(projectIds: number[]): Record<number, ProjectKnowledge[]> {
  const result: Record<number, ProjectKnowledge[]> = {};
  for (const id of projectIds) result[id] = [];
  if (projectIds.length === 0) return result;
  const placeholders = projectIds.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT * FROM project_knowledge
       WHERE project_id IN (${placeholders})
       ORDER BY project_id ASC, CASE category
         WHEN 'concept' THEN 0 WHEN 'flow' THEN 1 WHEN 'rule' THEN 2
         WHEN 'boundary' THEN 3 WHEN 'faq' THEN 4 WHEN 'history' THEN 5
         ELSE 6 END, id ASC`
    )
    .all(...projectIds) as KnowledgeRow[];
  for (const row of rows) {
    if (!result[row.project_id]) result[row.project_id] = [];
    result[row.project_id].push(hydrate(row));
  }
  return result;
}

function actorOf(identity: Identity) {
  return identity.kind === "user"
    ? { actorType: "user" as const, actorId: identity.userId, actorLabel: identity.username }
    : { actorType: "api_key" as const, actorId: identity.apiKeyId, actorLabel: identity.name };
}

function validateTitle(raw: string) {
  const title = raw.trim();
  if (!title) throw new Error("标题必填");
  if (title.length > 120) throw new Error("标题不能超过 120 字");
  return title;
}

function validateBody(raw: string) {
  if (raw.length > 4000) throw new Error("正文不能超过 4000 字");
  return raw;
}

function sourceLabelFor(
  sourceKind: KnowledgeSourceKind,
  sourceId: number | null,
  given: string
) {
  if (sourceKind === "ask_run" && sourceId) return `问答 #${sourceId}`;
  if (sourceKind === "bug" && sourceId) {
    const bug = getDb()
      .prepare("SELECT public_id FROM bugs WHERE id = ?")
      .get(sourceId) as { public_id: string } | undefined;
    if (bug?.public_id) return bug.public_id;
  }
  if (sourceKind === "decision" && sourceId) {
    const decision = getDb()
      .prepare("SELECT public_id FROM project_decisions WHERE id = ?")
      .get(sourceId) as { public_id: string } | undefined;
    if (decision?.public_id) return decision.public_id;
  }
  return given.trim();
}

export function createKnowledge(
  identity: Identity,
  projectId: number,
  input: KnowledgeInput
): ProjectKnowledge {
  assertProjectAccess(identity, projectId);

  const actor = actorOf(identity);
  const t = nowIso();

  const fromAsk = input.fromAskRunId !== undefined && input.fromAskRunId !== null && input.fromAskRunId !== "";
  if (fromAsk) {
    const runId = Number(input.fromAskRunId);
    if (!Number.isInteger(runId) || runId <= 0) throw new Error("这次问答还没有回答");
    const run = getDb()
      .prepare("SELECT * FROM ask_runs WHERE id = ? AND project_id = ?")
      .get(runId, projectId) as
      | { id: number; question: string; answer: string; status: string }
      | undefined;
    if (!run || run.status !== "done") throw new Error("这次问答还没有回答");
    const body = answerWithoutJudgment(run.answer).trim().slice(0, 4000);
    if (!body) throw new Error("这次问答还没有回答");
    // 服务端按规则生成默认分类、标题、正文；忽略客户端传入的标题、分类或正文。
    const title = Array.from(run.question.trim()).slice(0, 120).join("");
    const category: KnowledgeCategory = "faq";
    const finalBody = validateBody(body);
    const sourceId = run.id;
    const id = getDb().transaction(() => {
      const info = getDb()
        .prepare(
          `INSERT INTO project_knowledge (
             project_id, category, title, body, source_kind, source_id, source_label,
             file_refs, actor_type, actor_id, actor_label, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'ask_run', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          projectId,
          category,
          title,
          finalBody,
          sourceId,
          `问答 #${sourceId}`,
          JSON.stringify(extractFileRefs(finalBody)),
          actor.actorType,
          actor.actorId,
          actor.actorLabel,
          t,
          t
        );
      return Number(info.lastInsertRowid);
    })();
    return getKnowledgeRow(id);
  }

  const category = input.category === undefined ? "concept" : input.category;
  if (!isUserKnowledgeCategory(category)) throw new Error("分类无效");
  const title = validateTitle(text(input.title));
  const body = validateBody(text(input.body));
  let sourceKind: KnowledgeSourceKind = "manual";
  let sourceId: number | null = null;
  if (input.sourceKind !== undefined && input.sourceKind !== null && input.sourceKind !== "") {
    if (
      input.sourceKind !== "manual" &&
      input.sourceKind !== "ask_run" &&
      input.sourceKind !== "bug" &&
      input.sourceKind !== "decision"
    ) {
      throw new Error("来源无效");
    }
    sourceKind = input.sourceKind;
  }
  if (sourceKind === "ask_run") {
    const idNum = Number(input.sourceId);
    if (!Number.isInteger(idNum) || idNum <= 0) throw new Error("这次问答还没有回答");
    const run = getDb()
      .prepare("SELECT id, status FROM ask_runs WHERE id = ? AND project_id = ?")
      .get(idNum, projectId) as { id: number; status: string } | undefined;
    if (!run || run.status !== "done") throw new Error("这次问答还没有回答");
    sourceId = idNum;
  } else if (sourceKind === "bug" || sourceKind === "decision") {
    const idNum = Number(input.sourceId);
    if (Number.isInteger(idNum) && idNum > 0) sourceId = idNum;
  }
  const sourceLabel = sourceLabelFor(sourceKind, sourceId, text(input.sourceLabel));

  const id = getDb().transaction(() => {
    const info = getDb()
      .prepare(
        `INSERT INTO project_knowledge (
           project_id, category, title, body, source_kind, source_id, source_label,
           file_refs, actor_type, actor_id, actor_label, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        category,
        title,
        body,
        sourceKind,
        sourceId,
        sourceLabel,
        JSON.stringify(extractFileRefs(body)),
        actor.actorType,
        actor.actorId,
        actor.actorLabel,
        t,
        t
      );
    return Number(info.lastInsertRowid);
  })();
  return getKnowledgeRow(id);
}

function getKnowledgeRow(id: number): ProjectKnowledge {
  const row = getDb()
    .prepare("SELECT * FROM project_knowledge WHERE id = ?")
    .get(id) as KnowledgeRow | undefined;
  if (!row) throw new Error("知识条目不存在");
  return hydrate(row);
}

export function updateKnowledge(
  identity: Identity,
  projectId: number,
  knowledgeId: number,
  patch: KnowledgePatch
): ProjectKnowledge {
  assertProjectAccess(identity, projectId);
  const existing = getDb()
    .prepare("SELECT * FROM project_knowledge WHERE id = ? AND project_id = ?")
    .get(knowledgeId, projectId) as KnowledgeRow | undefined;
  if (!existing) throw new Error("知识条目不存在");
  const category = patch.category === undefined ? existing.category : patch.category;
  if (!isKnowledgeCategory(category)) throw new Error("分类无效");
  // history 只由迁移写入；编辑已有历史条目时保留原分类，但不能把其他条目改成历史分类。
  if (category === "history" && existing.category !== "history") throw new Error("分类无效");
  const title =
    patch.title === undefined ? existing.title : validateTitle(text(patch.title));
  const body = patch.body === undefined ? existing.body : validateBody(text(patch.body));
  const t = nowIso();
  getDb()
    .prepare(
      `UPDATE project_knowledge
       SET category = ?, title = ?, body = ?, file_refs = ?, updated_at = ?
       WHERE id = ? AND project_id = ?`
    )
    .run(
      category,
      title,
      body,
      JSON.stringify(extractFileRefs(body)),
      t,
      knowledgeId,
      projectId
    );
  return getKnowledgeRow(knowledgeId);
}

export function deleteKnowledge(
  identity: Identity,
  projectId: number,
  knowledgeId: number
): ProjectKnowledge[] {
  assertProjectAccess(identity, projectId);
  const existing = getDb()
    .prepare("SELECT id FROM project_knowledge WHERE id = ? AND project_id = ?")
    .get(knowledgeId, projectId);
  if (!existing) throw new Error("知识条目不存在");
  getDb()
    .prepare("DELETE FROM project_knowledge WHERE id = ? AND project_id = ?")
    .run(knowledgeId, projectId);
  return listKnowledge({ projectId });
}

export function listKnowledgeFromAskRun(runId: number) {
  const rows = getDb()
    .prepare(
      `SELECT id, project_id, title FROM project_knowledge
       WHERE source_kind = 'ask_run' AND source_id = ?
       ORDER BY id`
    )
    .all(runId) as { id: number; project_id: number; title: string }[];
  return rows;
}

export function knowledgeLiteByProject(projectId: number): KnowledgeLite[] {
  const rows = getDb()
    .prepare(
      `SELECT id, category, title, body, updated_at
       FROM project_knowledge
       WHERE project_id = ? AND category != 'history'
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId) as KnowledgeLite[];
  return rows;
}

export function knowledgeCountByProject(projectIds: number[]): Record<number, number> {
  const result: Record<number, number> = {};
  for (const id of projectIds) result[id] = 0;
  if (projectIds.length === 0) return result;
  const placeholders = projectIds.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT project_id, COUNT(*) AS c FROM project_knowledge
       WHERE project_id IN (${placeholders})
       GROUP BY project_id`
    )
    .all(...projectIds) as { project_id: number; c: number }[];
  for (const row of rows) result[row.project_id] = row.c;
  return result;
}

export function knowledgeCount(projectId: number): number {
  return (
    getDb()
      .prepare("SELECT COUNT(*) AS c FROM project_knowledge WHERE project_id = ?")
      .get(projectId) as { c: number }
  ).c;
}
