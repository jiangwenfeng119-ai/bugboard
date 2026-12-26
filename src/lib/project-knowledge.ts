import { answerWithoutJudgment, normalizeQuestion, questionTitle } from "./ask-core";
import { getDb, nowIso } from "./db";
import { canAccessProject, requirePermission } from "./permissions";
import type { Identity } from "./types";

export type KnowledgeCategory = "concept" | "flow" | "rule" | "boundary" | "faq" | "history";
export type KnowledgeSourceKind = "manual" | "ask_run" | "bug" | "decision";

export type ProjectKnowledge = {
  id: number;
  project_id: number;
  category: KnowledgeCategory;
  title: string;
  body: string;
  source_kind: KnowledgeSourceKind;
  source_id: number | null;
  source_label: string;
  file_refs: string[];
  actor_type: "user" | "api_key" | null;
  actor_id: number | null;
  actor_label: string;
  created_at: string;
  updated_at: string;
};

export const KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  "concept",
  "flow",
  "rule",
  "boundary",
  "faq",
  "history",
];

export const KNOWLEDGE_CATEGORY_LABEL: Record<KnowledgeCategory, string> = {
  concept: "概念",
  flow: "流程与做法",
  rule: "规则",
  boundary: "边界",
  faq: "常见问题",
  history: "历史记录",
};

export const USER_KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  "concept",
  "flow",
  "rule",
  "boundary",
  "faq",
];

export const KNOWLEDGE_CATEGORY_ORDER: Record<KnowledgeCategory, number> = {
  concept: 0,
  flow: 1,
  rule: 2,
  boundary: 3,
  faq: 4,
  history: 5,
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

export function extractFileRefs(textValue: string): string[] {
  const pattern = /(?:^|[^\w./-])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,8})/g;
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const match of textValue.matchAll(pattern)) {
    const ref = match[1];
    if (!ref || ref.includes("..") || ref.length > 180) continue;
    if (seen.has(ref)) continue;
    seen.add(ref);
    refs.push(ref);
    if (refs.length >= 20) break;
  }
  return refs;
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

export type KnowledgeLite = Pick<
  ProjectKnowledge,
  "id" | "category" | "title" | "body" | "updated_at"
>;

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

const STOP_CHARS = /[\s,，。.!?！？:：;；、'"“”‘’()（）[\]【】{}<>《》—\-_/\\|~`·]+/;

export function knowledgeTerms(question: string): string[] {
  const norm = normalizeQuestion(question);
  const tokens = norm.split(STOP_CHARS).filter((token) => token.length >= 2);
  const terms = new Set<string>();
  for (const token of tokens) {
    terms.add(token);
    // 中文长句补 2 字滑窗，避免整句匹配不上
    if (/[\u4e00-\u9fff]/.test(token) && Array.from(token).length > 2) {
      const chars = Array.from(token);
      for (let i = 0; i + 2 <= chars.length; i += 1) {
        terms.add(`${chars[i]}${chars[i + 1]}`);
      }
    }
  }
  return [...terms];
}

export function scoreKnowledgeItem(
  question: string,
  item: Pick<ProjectKnowledge, "category" | "title" | "body">,
  terms: string[]
): number {
  const q = normalizeQuestion(question);
  const title = item.title.toLowerCase();
  const body = item.body.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (!term) continue;
    if (title.includes(term) || (q && title.includes(q))) score += 3;
    else if (body.includes(term)) score += 1;
  }
  if (score === 0) return 0;
  // 概念、规则、边界类命中时加权 +1；没命中任何词的条目不带。
  if (item.category === "concept" || item.category === "rule" || item.category === "boundary") {
    score += 1;
  }
  return score;
}

const KNOWLEDGE_ASK_MAX = 8;
const KNOWLEDGE_EXCERPT_MAX = 500;
const KNOWLEDGE_SECTION_MAX = 3500;

export type KnowledgeAskSelection = {
  item: Pick<ProjectKnowledge, "id" | "category" | "title" | "body" | "updated_at">;
  excerpt: string;
};

export function selectKnowledgeForAsk(
  question: string,
  items: Pick<ProjectKnowledge, "id" | "category" | "title" | "body" | "updated_at">[]
): KnowledgeAskSelection[] {
  const terms = knowledgeTerms(question);
  const scored = items
    .map((item) => ({ item, score: scoreKnowledgeItem(question, item, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.item.updated_at.localeCompare(a.item.updated_at);
    });

  const selected: KnowledgeAskSelection[] = [];
  let used = 0;
  for (const entry of scored.slice(0, KNOWLEDGE_ASK_MAX)) {
    const excerpt = entry.item.body.trim().slice(0, KNOWLEDGE_EXCERPT_MAX);
    const rendered = `「${entry.item.title}」（${KNOWLEDGE_CATEGORY_LABEL[entry.item.category]}）：${excerpt}`;
    if (used + rendered.length > KNOWLEDGE_SECTION_MAX && selected.length > 0) break;
    used += rendered.length;
    selected.push({ item: entry.item, excerpt });
  }
  return selected;
}

export function knowledgeForAskPrompt(
  question: string,
  items: Pick<ProjectKnowledge, "id" | "category" | "title" | "body" | "updated_at">[]
): { title: string; categoryLabel: string; excerpt: string }[] {
  return selectKnowledgeForAsk(question, items).map((entry) => ({
    title: entry.item.title,
    categoryLabel: KNOWLEDGE_CATEGORY_LABEL[entry.item.category],
    excerpt: entry.excerpt,
  }));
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
