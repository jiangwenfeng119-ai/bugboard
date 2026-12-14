import fs from "fs";
import path from "path";
import { getDb, nowIso } from "./db";
import { canAccessProject, isProjectAdmin } from "./permissions";
import {
  absoluteAttachmentPath,
  discardAttachmentFile,
  writeAttachmentFile,
  MAX_FILE_BYTES,
} from "./uploads";
import type { Identity } from "./types";
import type { TestSurface } from "./test-handbook-prefill";

const FLOW_TITLE_MAX = 80;
const STEP_TITLE_MAX = 200;
const ACCOUNT_MAX = 80;
const ACTION_MAX = 8000;
const EXPECTED_MAX = 8000;
const ACTUAL_MAX = 8000;
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

type FlowRow = {
  id: number;
  project_id: number;
  title: string;
  position: number;
  created_at: string;
  updated_at: string;
};

type StepRow = {
  id: number;
  project_id: number;
  flow_id: number;
  title: string;
  surface: TestSurface;
  account_label: string;
  action: string;
  expected: string;
  image_path: string;
  position: number;
  content_updated_at: string;
  created_at: string;
  updated_at: string;
};

type ResultRow = {
  id: number;
  step_id: number;
  user_id: number;
  status: "untested" | "pass" | "fail";
  actual: string;
  bug_id: number | null;
  updated_at: string;
  public_id: string | null;
};

export type TestResultView = {
  status: "untested" | "pass" | "fail";
  actual: string;
  bugId: number | null;
  publicId: string | null;
};

export type TestStepView = {
  id: number;
  flowId: number;
  title: string;
  surface: TestSurface;
  accountLabel: string;
  action: string;
  expected: string;
  imageUrl: string | null;
  position: number;
  changedAfterCheck: boolean;
  result: TestResultView | null;
};

export type TestFlowView = {
  id: number;
  title: string;
  position: number;
  steps: TestStepView[];
};

export type TestHandbookPayload = {
  flows: TestFlowView[];
  results: TestResultView[];
};

function requireProject(identity: Identity, projectId: number) {
  if (!Number.isInteger(projectId) || projectId <= 0) throw new Error("项目不存在");
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
  const row = getDb().prepare("SELECT id FROM projects WHERE id = ?").get(projectId);
  if (!row) throw new Error("项目不存在");
}

function requireEditor(identity: Identity, projectId: number) {
  requireProject(identity, projectId);
  if (!isProjectAdmin(identity, projectId)) throw new Error("需要管理员权限");
}

function cleanTitle(raw: unknown, max: number, empty: string, tooLong: string) {
  if (typeof raw !== "string") throw new Error(empty);
  const title = raw.trim();
  if (!title) throw new Error(empty);
  if (title.length > max) throw new Error(tooLong);
  return title;
}

function cleanOptional(raw: unknown, max: number, tooLong: string) {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") throw new Error(tooLong);
  const value = raw.trim();
  if (value.length > max) throw new Error(tooLong);
  return value;
}

function parseSurface(raw: unknown): TestSurface {
  if (raw !== "app" && raw !== "pc") throw new Error("要写明在 App 还是 PC 做");
  return raw;
}

function parseStatus(raw: unknown): "untested" | "pass" | "fail" {
  if (raw !== "untested" && raw !== "pass" && raw !== "fail") {
    throw new Error("结果只能是未测、通过或不通过");
  }
  return raw;
}

function flowById(projectId: number, flowId: number) {
  const row = getDb()
    .prepare("SELECT * FROM test_flows WHERE id = ? AND project_id = ?")
    .get(flowId, projectId) as FlowRow | undefined;
  if (!row) throw new Error("这一步已经没有了");
  return row;
}

function stepById(stepId: number) {
  return getDb().prepare("SELECT * FROM test_steps WHERE id = ?").get(stepId) as StepRow | undefined;
}

function renumberFlows(projectId: number) {
  const rows = getDb()
    .prepare("SELECT id FROM test_flows WHERE project_id = ? ORDER BY position, id")
    .all(projectId) as { id: number }[];
  const update = getDb().prepare("UPDATE test_flows SET position = ? WHERE id = ?");
  rows.forEach((row, index) => update.run(index + 1, row.id));
}

function renumberSteps(flowId: number) {
  const rows = getDb()
    .prepare("SELECT id FROM test_steps WHERE flow_id = ? ORDER BY position, id")
    .all(flowId) as { id: number }[];
  const update = getDb().prepare("UPDATE test_steps SET position = ? WHERE id = ?");
  rows.forEach((row, index) => update.run(index + 1, row.id));
}

function parseIdList(ids: unknown, existing: number[]) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "number" || !Number.isInteger(id))) {
    throw new Error("顺序和现有条目对不上");
  }
  const next = ids as number[];
  const same =
    next.length === existing.length &&
    existing.every((id) => next.includes(id)) &&
    new Set(next).size === next.length;
  if (!same) throw new Error("顺序和现有条目对不上");
  return next;
}

function resultView(row: ResultRow): TestResultView {
  return {
    status: row.status,
    actual: row.actual,
    bugId: row.bug_id,
    publicId: row.public_id,
  };
}

export type AcceptanceStep = {
  id: number;
  title: string;
  status: "untested" | "pass" | "fail";
};

/** Steps the reporter can check while confirming. Empty for API keys. */
export function listAcceptanceSteps(identity: Identity, projectId: number): AcceptanceStep[] {
  requireProject(identity, projectId);
  if (identity.kind !== "user") return [];
  const rows = getDb()
    .prepare(
      `SELECT s.id, s.title, r.status AS result_status
       FROM test_steps s
       LEFT JOIN test_results r ON r.step_id = s.id AND r.user_id = ?
       WHERE s.project_id = ?
       ORDER BY s.position, s.id`
    )
    .all(identity.userId, projectId) as {
    id: number;
    title: string;
    result_status: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    status: row.result_status === "pass" || row.result_status === "fail" ? row.result_status : "untested",
  }));
}

export function listTestHandbook(identity: Identity, projectId: number): TestHandbookPayload {
  requireProject(identity, projectId);
  const flows = getDb()
    .prepare("SELECT * FROM test_flows WHERE project_id = ? ORDER BY position, id")
    .all(projectId) as FlowRow[];
  const steps = getDb()
    .prepare("SELECT * FROM test_steps WHERE project_id = ? ORDER BY position, id")
    .all(projectId) as StepRow[];
  const userId = identity.kind === "user" ? identity.userId : null;
  const results =
    userId == null
      ? []
      : (getDb()
          .prepare(
            `SELECT r.*, b.public_id AS public_id
             FROM test_results r
             JOIN test_steps s ON s.id = r.step_id
             LEFT JOIN bugs b ON b.id = r.bug_id
             WHERE r.user_id = ? AND s.project_id = ?`
          )
          .all(userId, projectId) as ResultRow[]);
  const byStep = new Map(results.map((row) => [row.step_id, row]));
  return {
    flows: flows.map((flow) => ({
      id: flow.id,
      title: flow.title,
      position: flow.position,
      steps: steps
        .filter((step) => step.flow_id === flow.id)
        .map((step) => {
          const result = byStep.get(step.id);
          return {
            id: step.id,
            flowId: step.flow_id,
            title: step.title,
            surface: step.surface,
            accountLabel: step.account_label,
            action: step.action,
            expected: step.expected,
            imageUrl: step.image_path
              ? `/api/projects/${projectId}/test-steps/${step.id}/image`
              : null,
            position: step.position,
            changedAfterCheck: Boolean(
              result && result.updated_at < step.content_updated_at
            ),
            result: result ? resultView(result) : null,
          };
        }),
    })),
    results: results.map(resultView),
  };
}

export function createTestFlow(identity: Identity, projectId: number, title: unknown) {
  requireEditor(identity, projectId);
  const clean = cleanTitle(title, FLOW_TITLE_MAX, "标题必填", "标题不能超过 80 字");
  const t = nowIso();
  const position = (
    getDb()
      .prepare("SELECT COALESCE(MAX(position), 0) AS n FROM test_flows WHERE project_id = ?")
      .get(projectId) as { n: number }
  ).n + 1;
  const info = getDb()
    .prepare(
      `INSERT INTO test_flows (project_id, title, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(projectId, clean, position, t, t);
  return listTestHandbook(identity, projectId).flows.find((flow) => flow.id === Number(info.lastInsertRowid));
}

export function updateTestFlow(
  identity: Identity,
  projectId: number,
  flowId: number,
  title: unknown
) {
  requireEditor(identity, projectId);
  flowById(projectId, flowId);
  const clean = cleanTitle(title, FLOW_TITLE_MAX, "标题必填", "标题不能超过 80 字");
  getDb()
    .prepare("UPDATE test_flows SET title = ?, updated_at = ? WHERE id = ?")
    .run(clean, nowIso(), flowId);
}

export function deleteTestFlow(identity: Identity, projectId: number, flowId: number) {
  requireEditor(identity, projectId);
  const steps = getDb()
    .prepare("SELECT image_path FROM test_steps WHERE flow_id = ? AND project_id = ? AND image_path != ''")
    .all(flowId, projectId) as { image_path: string }[];
  const info = getDb().prepare("DELETE FROM test_flows WHERE id = ? AND project_id = ?").run(flowId, projectId);
  if (info.changes === 0) throw new Error("这一步已经没有了");
  renumberFlows(projectId);
  for (const step of steps) discardAttachmentFile(step.image_path);
}

export function reorderTestFlows(identity: Identity, projectId: number, ids: unknown) {
  requireEditor(identity, projectId);
  const existing = (
    getDb()
      .prepare("SELECT id FROM test_flows WHERE project_id = ? ORDER BY position, id")
      .all(projectId) as { id: number }[]
  ).map((row) => row.id);
  const next = parseIdList(ids, existing);
  const t = nowIso();
  const update = getDb().prepare("UPDATE test_flows SET position = ?, updated_at = ? WHERE id = ?");
  getDb().transaction(() => {
    next.forEach((id, index) => update.run(index + 1, t, id));
  })();
}

export function createTestStep(
  identity: Identity,
  projectId: number,
  flowId: number,
  input: Record<string, unknown>
) {
  requireEditor(identity, projectId);
  flowById(projectId, flowId);
  const title = cleanTitle(input.title, STEP_TITLE_MAX, "标题必填", "标题不能超过 200 字");
  const surface = parseSurface(input.surface);
  const account = cleanOptional(input.accountLabel, ACCOUNT_MAX, "账号不能超过 80 字") ?? "";
  const action = cleanOptional(input.action, ACTION_MAX, "操作不能超过 8000 字") ?? "";
  const expected = cleanOptional(input.expected, EXPECTED_MAX, "期望不能超过 8000 字") ?? "";
  const t = nowIso();
  const position = (
    getDb()
      .prepare("SELECT COALESCE(MAX(position), 0) AS n FROM test_steps WHERE flow_id = ?")
      .get(flowId) as { n: number }
  ).n + 1;
  getDb()
    .prepare(
      `INSERT INTO test_steps (
         project_id, flow_id, title, surface, account_label, action, expected, image_path,
         position, content_updated_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
    )
    .run(projectId, flowId, title, surface, account, action, expected, position, t, t, t);
}

export function updateTestStep(
  identity: Identity,
  projectId: number,
  stepId: number,
  input: Record<string, unknown>
) {
  requireEditor(identity, projectId);
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId) throw new Error("这一步已经没有了");
  const next = { ...step };
  let contentChanged = false;
  if ("title" in input) {
    next.title = cleanTitle(input.title, STEP_TITLE_MAX, "标题必填", "标题不能超过 200 字");
    contentChanged = contentChanged || next.title !== step.title;
  }
  if ("surface" in input) {
    next.surface = parseSurface(input.surface);
    contentChanged = contentChanged || next.surface !== step.surface;
  }
  if ("accountLabel" in input) {
    next.account_label = cleanOptional(input.accountLabel, ACCOUNT_MAX, "账号不能超过 80 字") ?? "";
    contentChanged = contentChanged || next.account_label !== step.account_label;
  }
  if ("action" in input) {
    next.action = cleanOptional(input.action, ACTION_MAX, "操作不能超过 8000 字") ?? "";
    contentChanged = contentChanged || next.action !== step.action;
  }
  if ("expected" in input) {
    next.expected = cleanOptional(input.expected, EXPECTED_MAX, "期望不能超过 8000 字") ?? "";
    contentChanged = contentChanged || next.expected !== step.expected;
  }
  const t = nowIso();
  getDb()
    .prepare(
      `UPDATE test_steps
       SET title = ?, surface = ?, account_label = ?, action = ?, expected = ?,
           content_updated_at = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      next.title,
      next.surface,
      next.account_label,
      next.action,
      next.expected,
      contentChanged ? t : step.content_updated_at,
      t,
      step.id
    );
}

export function deleteTestStep(identity: Identity, projectId: number, stepId: number) {
  requireEditor(identity, projectId);
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId) throw new Error("这一步已经没有了");
  getDb().prepare("DELETE FROM test_steps WHERE id = ?").run(step.id);
  renumberSteps(step.flow_id);
  if (step.image_path) discardAttachmentFile(step.image_path);
}

export function reorderTestSteps(
  identity: Identity,
  projectId: number,
  flowId: number,
  ids: unknown
) {
  requireEditor(identity, projectId);
  flowById(projectId, flowId);
  const existing = (
    getDb()
      .prepare("SELECT id FROM test_steps WHERE flow_id = ? ORDER BY position, id")
      .all(flowId) as { id: number }[]
  ).map((row) => row.id);
  const next = parseIdList(ids, existing);
  const t = nowIso();
  const update = getDb().prepare(
    "UPDATE test_steps SET position = ?, updated_at = ? WHERE id = ? AND flow_id = ?"
  );
  getDb().transaction(() => {
    next.forEach((id, index) => update.run(index + 1, t, id, flowId));
  })();
}

export function assertTestStepImage(filename: string, size: number) {
  if (size > MAX_FILE_BYTES) throw new Error("单文件不能超过 50MB");
  const ext = path.extname(filename).toLowerCase();
  if (!IMAGE_EXT.has(ext)) throw new Error(`不支持的文件类型：${ext || "(无扩展名)"}`);
}

export function saveTestStepImage(
  identity: Identity,
  projectId: number,
  stepId: number,
  file: { filename: string; buffer: Buffer }
) {
  requireEditor(identity, projectId);
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId) throw new Error("这一步已经没有了");
  assertTestStepImage(file.filename, file.buffer.length);
  const written = writeAttachmentFile(path.join("test-steps", String(step.id)), file.filename, file.buffer);
  const previous = step.image_path;
  const t = nowIso();
  getDb()
    .prepare(
      "UPDATE test_steps SET image_path = ?, content_updated_at = ?, updated_at = ? WHERE id = ?"
    )
    .run(written.rel, t, t, step.id);
  if (previous) discardAttachmentFile(previous);
}

export function clearTestStepImage(identity: Identity, projectId: number, stepId: number) {
  requireEditor(identity, projectId);
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId) throw new Error("这一步已经没有了");
  if (!step.image_path) return;
  const t = nowIso();
  getDb()
    .prepare(
      "UPDATE test_steps SET image_path = '', content_updated_at = ?, updated_at = ? WHERE id = ?"
    )
    .run(t, t, step.id);
  discardAttachmentFile(step.image_path);
}

export function readTestStepImage(identity: Identity, projectId: number, stepId: number) {
  requireProject(identity, projectId);
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId || !step.image_path) throw new Error("文件丢失");
  const abs = absoluteAttachmentPath(step.image_path);
  if (!fs.existsSync(abs)) throw new Error("文件丢失");
  return {
    filename: path.basename(step.image_path),
    buffer: fs.readFileSync(abs),
  };
}

export function saveTestResult(
  identity: Identity,
  projectId: number,
  stepId: number,
  input: { status?: unknown; actual?: unknown }
) {
  requireProject(identity, projectId);
  if (identity.kind !== "user") throw new Error("只有登录用户能保存测试结果");
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId) throw new Error("这一步已经没有了");
  const status = parseStatus(input.status);
  const existing = getDb()
    .prepare("SELECT * FROM test_results WHERE step_id = ? AND user_id = ?")
    .get(step.id, identity.userId) as ResultRow | undefined;
  let actual = existing?.actual ?? "";
  if ("actual" in input && input.actual !== undefined) {
    if (typeof input.actual !== "string") throw new Error("实际结果不能超过 8000 字");
    if (input.actual.length > ACTUAL_MAX) throw new Error("实际结果不能超过 8000 字");
    actual = input.actual;
  }
  const t = nowIso();
  if (!existing) {
    getDb()
      .prepare(
        `INSERT INTO test_results (step_id, user_id, status, actual, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(step.id, identity.userId, status, actual, t);
  } else {
    getDb()
      .prepare(
        "UPDATE test_results SET status = ?, actual = ?, updated_at = ? WHERE id = ?"
      )
      .run(status, actual, t, existing.id);
  }
}

export function assertTestStepLink(
  identity: Identity,
  projectId: number,
  stepId: number
) {
  if (identity.kind !== "user") throw new Error("只有登录用户能把报障挂到测试步骤上");
  const step = stepById(stepId);
  if (!step || step.project_id !== projectId) throw new Error("这一步已经没有了");
  const result = getDb()
    .prepare("SELECT status, bug_id FROM test_results WHERE step_id = ? AND user_id = ?")
    .get(step.id, identity.userId) as { status: string; bug_id: number | null } | undefined;
  if (!result || result.status !== "fail") throw new Error("这一步现在不是不通过");
  if (result.bug_id != null) throw new Error("这一步已经挂了报障");
}

export function writeTestStepLink(
  identity: Identity,
  projectId: number,
  stepId: number,
  bugId: number
) {
  if (identity.kind !== "user") throw new Error("只有登录用户能把报障挂到测试步骤上");
  const info = getDb()
    .prepare(
      `UPDATE test_results
       SET bug_id = ?
       WHERE step_id = ?
         AND user_id = ?
         AND status = 'fail'
         AND bug_id IS NULL
         AND step_id IN (SELECT id FROM test_steps WHERE id = ? AND project_id = ?)`
    )
    .run(bugId, stepId, identity.userId, stepId, projectId);
  if (info.changes !== 1) {
    assertTestStepLink(identity, projectId, stepId);
    throw new Error("这一步已经挂了报障");
  }
}

export function testStepImagePaths(projectId: number) {
  return getDb()
    .prepare(
      "SELECT image_path AS storage_path FROM test_steps WHERE project_id = ? AND image_path != ''"
    )
    .all(projectId) as { storage_path: string }[];
}
