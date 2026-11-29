import { getDb } from "./db";
import { getHandbook } from "./handbook";
import type { HandbookDecision } from "./handbook-text";
import { getProject } from "./services";
import type { BugStatus, Identity } from "./types";

const FIX_STATUSES = new Set<BugStatus>([
  "pending",
  "fixing",
  "needs_info",
  "ready_to_release",
  "awaiting_confirm",
]);

export function splitWorkBugs<T extends { status: string }>(bugs: T[]) {
  return {
    fix: bugs.filter((bug) => FIX_STATUSES.has(bug.status as BugStatus)),
    product: bugs.filter((bug) => bug.status === "needs_product"),
  };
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
  updated_at: string;
};

export type WorkAsk = {
  question: string;
  answer: string;
  created_at: string;
};

export function loadProjectWork(identity: Identity, projectId: number) {
  getProject(identity, projectId);
  const rows = getDb()
    .prepare(
      `SELECT id, public_id, title, status, updated_at
       FROM bugs
       WHERE project_id = ?
         AND status IN ('pending','fixing','needs_info','ready_to_release','awaiting_confirm','needs_product')
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId) as WorkBug[];
  const lanes = splitWorkBugs(rows);
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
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
  return {
    fix: lanes.fix,
    product: lanes.product,
    exists: asks,
    declined: latestDeclines(getHandbook(projectId).decisions).slice(0, 12),
  };
}
