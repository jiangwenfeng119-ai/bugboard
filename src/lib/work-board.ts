import { getDb } from "./db";
import { getHandbook } from "./handbook";
import type { HandbookDecision } from "./handbook-text";
import { bugWaitingLabel, closeoutNotesForBugs, getProject } from "./services";
import { explainAskFailure } from "./ask-core";
import { shanghaiDateKey } from "./time";
import type { ActorType, BugStatus, Identity } from "./types";

export const INVALID_STALE_MS = 7 * 24 * 60 * 60 * 1000;
export const MIRROR_STALE_MS = 3 * 24 * 60 * 60 * 1000;
const ASK_STUCK_MS = 10 * 60 * 1000;

const FIX_STATUSES = new Set<BugStatus>([
  "pending",
  "fixing",
  "needs_info",
  "ready_to_release",
]);

export function splitWorkBugs<T extends { status: string }>(bugs: T[]) {
  return {
    fix: bugs.filter((bug) => FIX_STATUSES.has(bug.status as BugStatus)),
    confirm: bugs.filter((bug) => bug.status === "awaiting_confirm"),
    product: bugs.filter((bug) => bug.status === "needs_product"),
    invalid: bugs.filter((bug) => bug.status === "invalid"),
  };
}

export function splitInvalidByAge<T extends { updated_at: string }>(bugs: T[], now = Date.now()) {
  const recent: T[] = [];
  const stale: T[] = [];
  for (const bug of bugs) {
    const at = Date.parse(bug.updated_at);
    if (Number.isFinite(at) && now - at >= INVALID_STALE_MS) stale.push(bug);
    else recent.push(bug);
  }
  return { recent, stale };
}

export function plainAskExcerpt(answer: string) {
  return answer
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\|/g, " ")
    .replace(/-{2,}/g, " ")
    .replace(/[*`#]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function mirrorNotice(input: { updatedAt: string | null; hasRepo: boolean; now?: number }) {
  if (!input.hasRepo) return "";
  const now = input.now ?? Date.now();
  if (!input.updatedAt) return "还没有项目代码记录，问答对不上现在的代码。";
  const at = Date.parse(input.updatedAt);
  if (!Number.isFinite(at) || now - at < MIRROR_STALE_MS) return "";
  const day = shanghaiDateKey(input.updatedAt) || input.updatedAt.slice(0, 10);
  return `项目代码停在 ${day}，问答可能对不上现在的代码。`;
}

export function waitingOn(
  bug: {
    status: string;
    reporter_label: string;
    waiting_label?: string;
    updated_at?: string;
  },
  now = Date.now()
) {
  const who = bug.waiting_label?.trim() || bug.reporter_label;
  let label = "";
  if (bug.status === "awaiting_confirm" || bug.status === "invalid") label = `等 ${who}`;
  else if (bug.status === "needs_info") label = `等 ${who} 补材料`;
  if (!label) return "";
  const days = waitedDays(bug.updated_at, now);
  return days >= 1 ? `${label} · 已等 ${days} 天` : label;
}

export function waitedDays(updatedAt: string | undefined, now = Date.now()) {
  const at = Date.parse(updatedAt || "");
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, Math.floor((now - at) / (24 * 60 * 60 * 1000)));
}

export function latestDeclines(decisions: HandbookDecision[]) {
  const seen = new Set<string>();
  const declined: HandbookDecision[] = [];
  for (const decision of decisions) {
    if (seen.has(decision.public_id)) continue;
    seen.add(decision.public_id);
    if (decision.conclusion === "decline") declined.push(decision);
  }
  return declined;
}

export type WorkBug = {
  id: number;
  public_id: string;
  title: string;
  status: BugStatus;
  reporter_label: string;
  waiting_label?: string;
  close_note?: string;
  created_at: string;
  updated_at: string;
};

export type WorkAsk = {
  question: string;
  answer: string;
  created_at: string;
};

export type WorkMiss = {
  question: string;
  detail: string;
  created_at: string;
};

export type WorkCapture = {
  id: number;
  title: string;
  updated_at: string;
};

export function loadProjectWork(identity: Identity, projectId: number) {
  const project = getProject(identity, projectId);
  const rows = getDb()
    .prepare(
      `SELECT b.id, b.public_id, b.title, b.status, b.created_at, b.updated_at,
              b.reporter_type, b.reporter_id,
              CASE
                WHEN b.reporter_type = 'user' THEN COALESCE(u.username, '已删除用户 #' || b.reporter_id)
                ELSE COALESCE('Key:' || k.name, '已删除 Key #' || b.reporter_id)
              END AS reporter_label
       FROM bugs b
       LEFT JOIN users u ON b.reporter_type = 'user' AND u.id = b.reporter_id
       LEFT JOIN api_keys k ON b.reporter_type = 'api_key' AND k.id = b.reporter_id
       WHERE b.project_id = ?
         AND b.status IN ('pending','fixing','needs_info','ready_to_release','awaiting_confirm','needs_product','invalid')
       ORDER BY b.updated_at DESC, b.id DESC`
    )
    .all(projectId) as (WorkBug & {
    reporter_type: ActorType;
    reporter_id: number;
  })[];
  for (const row of rows) {
    row.waiting_label = bugWaitingLabel({
      project_id: projectId,
      reporter_type: row.reporter_type,
      reporter_id: row.reporter_id,
      reporter_label: row.reporter_label,
    });
  }
  const notes = closeoutNotesForBugs(
    rows.filter((row) => row.status === "awaiting_confirm").map((row) => row.id)
  );
  for (const row of rows) {
    const note = notes.get(row.id);
    if (note) row.close_note = note;
  }
  const lanes = splitWorkBugs(rows);
  const invalid = splitInvalidByAge(lanes.invalid);
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const stuckBefore = new Date(Date.now() - ASK_STUCK_MS).toISOString();
  const asks = getDb()
    .prepare(
      `SELECT r.question, r.answer, r.created_at
       FROM ask_runs r
       INNER JOIN (
         SELECT question_norm, MAX(id) AS id
         FROM ask_runs
         WHERE project_id = ? AND status = 'done' AND judgment = 'exists' AND created_at >= ?
         GROUP BY question_norm
       ) latest ON latest.id = r.id
       ORDER BY r.id DESC
       LIMIT 12`
    )
    .all(projectId, since) as WorkAsk[];
  const misses = getDb()
    .prepare(
      `SELECT r.question, r.status, r.error, r.created_at, r.updated_at
       FROM ask_runs r
       INNER JOIN (
         SELECT question_norm, MAX(id) AS id
         FROM ask_runs
         WHERE project_id = ? AND created_at >= ?
         GROUP BY question_norm
       ) latest ON latest.id = r.id
       WHERE r.status IN ('failed', 'reverted', 'streaming')
       ORDER BY r.id DESC
       LIMIT 12`
    )
    .all(projectId, since) as {
    question: string;
    status: string;
    error: string;
    created_at: string;
    updated_at: string;
  }[];
  const mirror = getDb()
    .prepare("SELECT updated_at FROM ask_mirrors WHERE project_id = ?")
    .get(projectId) as { updated_at: string } | undefined;
  const release = getDb()
    .prepare(
      `SELECT result, detail FROM project_changes
       WHERE project_id = ? AND kind = 'release'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(projectId) as { result: string | null; detail: string | null } | undefined;
  const captures = getDb()
    .prepare(
      `SELECT id, title, updated_at FROM capture_sessions
       WHERE project_id = ? AND status = 'review'
       ORDER BY updated_at ASC, id ASC
       LIMIT 8`
    )
    .all(projectId) as WorkCapture[];
  const releaseFailure =
    lanes.fix.some((bug) => bug.status === "ready_to_release") && release?.result === "failed"
      ? (release.detail || "").trim() || "发布失败"
      : "";
  return {
    fix: lanes.fix,
    confirm: lanes.confirm,
    product: lanes.product,
    invalidRecent: invalid.recent,
    invalidStale: invalid.stale,
    exists: asks,
    missed: misses.flatMap((row) => {
      if (row.status === "streaming" && row.updated_at >= stuckBefore) return [];
      const detail =
        row.status === "reverted"
          ? "这次试图改代码，已经撤回"
          : explainAskFailure(row.error || "") || (row.status === "streaming" ? "还停在生成中" : "没答上");
      return [{ question: row.question, detail, created_at: row.created_at }];
    }),
    captures,
    releaseFailure,
    mirrorNotice: mirrorNotice({
      updatedAt: mirror?.updated_at ?? null,
      hasRepo: Boolean(project.github_url?.trim()),
    }),
    declined: latestDeclines(getHandbook(projectId).decisions).slice(0, 12),
  };
}
