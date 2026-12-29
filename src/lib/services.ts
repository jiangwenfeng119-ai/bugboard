import { assertOpenAskDraft, listOpenAskDrafts, submitAskDraft } from "./ask-draft";
import { getDb, isSetupComplete, nowIso } from "./db";
import { buildAnalyticsTrend } from "./analytics-trend";
import {
  adminInboxShows,
  readBehavior,
  readBehaviors,
  wakeSourceFor,
  wakesOnCreate,
  type WakeSource,
} from "./behavior";
import {
  scheduleAgentWake,
  shouldWakeOnAction,
  shouldWakeOnSupplement,
  type DispatchReason,
} from "./dispatch";
import { recordProductDecision } from "./handbook";
import { markdownSection } from "./handbook-memory";
import { BUG_BODY_MAX, BUG_TITLE_MAX } from "./limits";
import { recentShanghaiDateKeys, shanghaiDaySql, shanghaiDayStartIso, shanghaiYymmdd } from "./time";
import {
  actorFromIdentity,
  generateApiKey,
  getUserById,
  hashApiKey,
  hashPassword,
  verifyPassword,
} from "./auth";
import { captureFilePathsForProject } from "./captures";
import { assertTestStepLink, testStepImagePaths, writeTestStepLink } from "./test-handbook";
import { parseBugEvidence, type BugEvidenceInput } from "./evidence";
import {
  canAccessProject,
  canAssignRole,
  hasPermission,
  isProjectAdmin,
  listAccessibleProjectIds,
  permissionsOf,
  projectAdminIds,
  requireAnyPermission,
  requirePermission,
} from "./permissions";
import { matchesProductManager } from "./product-manager-match";
import {
  actsAsReporter,
  reporterStillPresent,
  standInLabel,
} from "./reporter-standin";
import { claimStagedUploads } from "./staged";
import {
  ACTION_LABEL,
  allowedActions,
  validateTransition,
  type TransitionAction,
} from "./state-machine";
import type {
  ActorType,
  AnalyticsRange,
  ApiKeyRow,
  AttachmentRow,
  BugRow,
  BugStatus,
  Identity,
  Priority,
  ProjectRole,
  ProjectRow,
  DayCountSeries,
  ReporterAnalytics,
  ReporterPresence,
  ReporterProjectStat,
  ReporterStat,
  Role,
  StatusCounts,
  StatusEventRow,
  UserRow,
} from "./types";
import { STATUS_LABEL } from "./types";
import {
  applyProfilePatch,
  emptyProfile,
  profileFromRow,
  type ProjectProfile,
} from "./project-profile";
import { syncLegacyEnvironments } from "./project-environments";
import { allocateProjectCode, assertUsableCode, nextPublicId } from "./ticket-id";
import { discardAttachmentFile, unlinkStoredPaths, writeAttachmentFile } from "./uploads";

function slugify(name: string) {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `project-${Date.now()}`;
}

function assertAccountCredentials(username: string, password: string) {
  const missingName = !username.trim();
  const shortPassword = password.length < 6;
  if (missingName && shortPassword) throw new Error("用户名必填，密码至少 6 位");
  if (missingName) throw new Error("用户名必填");
  if (shortPassword) throw new Error("密码至少 6 位");
}

/** Empty string is allowed. Non-empty values must look like an email address. */
function normalizeUserEmail(raw?: string | null) {
  const email = (raw ?? "").trim();
  if (!email) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("邮箱格式不正确");
  }
  return email;
}

const USER_PUBLIC_COLS =
  "id, username, email, role, active, created_at, updated_at";

export async function setupAdmin(username: string, password: string) {
  if (isSetupComplete()) throw new Error("系统已完成首装");
  assertAccountCredentials(username, password);
  const hash = await hashPassword(password);
  const t = nowIso();
  const insert = getDb().transaction(() => {
    const existing = getDb().prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
    if (existing.c > 0) throw new Error("系统已完成首装");
    return getDb()
      .prepare(
        `INSERT INTO users (username, password_hash, role, active, created_at, updated_at)
         VALUES (?, ?, 'superadmin', 1, ?, ?)`
      )
      .run(username.trim(), hash, t, t);
  });
  const info = insert.immediate();
  return getDb().prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid) as UserRow;
}

export async function login(username: string, password: string) {
  const user = getDb()
    .prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE")
    .get(username.trim()) as UserRow | undefined;
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw new Error("账号或密码错误");
  }
  if (!user.active) throw new Error("账号已禁用");
  return user;
}

export async function changeOwnPassword(
  identity: Identity,
  data: { currentPassword: string; newPassword: string }
) {
  if (identity.kind !== "user") throw new Error("无权修改密码");
  const user = getUserOrThrow(identity.userId);
  if (!user.active) throw new Error("账号已禁用");
  const currentPassword = data.currentPassword ?? "";
  const newPassword = data.newPassword ?? "";
  if (!(await verifyPassword(currentPassword, user.password_hash))) {
    throw new Error("当前密码不正确");
  }
  if (newPassword.length < 6) throw new Error("新密码至少 6 位");
  if (newPassword === currentPassword) throw new Error("新密码不能与当前密码相同");
  const hash = await hashPassword(newPassword);
  const next = user.session_version + 1;
  getDb()
    .prepare(
      "UPDATE users SET password_hash = ?, session_version = ?, updated_at = ? WHERE id = ?"
    )
    .run(hash, next, nowIso(), user.id);
  return next;
}

export function listProjects(identity: Identity): ProjectRow[] {
  const ids = listAccessibleProjectIds(identity);
  if (ids === "all") {
    return getDb()
      .prepare("SELECT * FROM projects ORDER BY updated_at DESC")
      .all() as ProjectRow[];
  }
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => "?").join(",");
  return getDb()
    .prepare(
      `SELECT * FROM projects WHERE id IN (${placeholders}) ORDER BY updated_at DESC`
    )
    .all(...ids) as ProjectRow[];
}

function takenProjectCodes(exceptId?: number) {
  const rows = getDb()
    .prepare("SELECT id, code FROM projects WHERE code IS NOT NULL AND code != ''")
    .all() as { id: number; code: string }[];
  return rows.flatMap((row) => (row.id === exceptId ? [] : [row.code]));
}

export function createProject(
  identity: Identity,
  data: { name: string; description?: string; slug?: string; code?: string } &
    Partial<ProjectProfile>
) {
  if (!requirePermission(identity, "projects.create")) throw new Error("需要管理员权限");
  const name = data.name.trim();
  if (!name) throw new Error("项目名称必填");
  const requestedSlug = (data.slug || slugify(name)).trim();
  const profile = applyProfilePatch(emptyProfile(), data);
  const t = nowIso();
  const insert = getDb().transaction(() => {
    let slug = requestedSlug;
    const exists = getDb().prepare("SELECT id FROM projects WHERE slug = ?").get(slug);
    if (exists) slug = `${slug}-${Date.now().toString(36)}`;
    const code = data.code?.trim()
      ? assertUsableCode(data.code, takenProjectCodes())
      : allocateProjectCode(name, slug, takenProjectCodes());
    try {
      const info = getDb()
        .prepare(
          `INSERT INTO projects (
            name, slug, code, description,
            product_manager, experience_officer,
            github_url, default_branch, tech_stack,
            design_url, docs_url,
            dev_url, test_url, prod_url,
            verify_env, agent_notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          name,
          slug,
          code,
          data.description?.trim() || "",
          profile.product_manager,
          profile.experience_officer,
          profile.github_url,
          profile.default_branch,
          profile.tech_stack,
          profile.design_url,
          profile.docs_url,
          profile.dev_url,
          profile.test_url,
          profile.prod_url,
          profile.verify_env,
          profile.agent_notes,
          t,
          t
        );
      const legacyEnv: Partial<Record<"dev_url" | "test_url" | "prod_url" | "verify_env", string>> = {};
      if (profile.dev_url) legacyEnv.dev_url = profile.dev_url;
      if (profile.test_url) legacyEnv.test_url = profile.test_url;
      if (profile.prod_url) legacyEnv.prod_url = profile.prod_url;
      if (profile.verify_env) legacyEnv.verify_env = profile.verify_env;
      syncLegacyEnvironments(Number(info.lastInsertRowid), legacyEnv);
      return info;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/UNIQUE/i.test(message)) throw new Error("项目名称或缩写冲突，请重试");
      throw error;
    }
  });
  const info = insert.immediate();
  return getDb()
    .prepare("SELECT * FROM projects WHERE id = ?")
    .get(info.lastInsertRowid) as ProjectRow;
}

export function deleteProject(identity: Identity, projectId: number) {
  if (!hasPermission(identity, "projects.delete")) throw new Error("无权删除项目");
  const project = getDb()
    .prepare("SELECT id FROM projects WHERE id = ?")
    .get(projectId);
  if (!project) throw new Error("项目不存在");

  const db = getDb();
  const paths = db.transaction(() => {
    const files = db
      .prepare(
        `SELECT storage_path FROM attachments
         WHERE (owner_type = 'bug' AND owner_id IN (SELECT id FROM bugs WHERE project_id = ?))
            OR (owner_type = 'status_event' AND owner_id IN (
              SELECT e.id FROM bug_status_events e
              JOIN bugs b ON b.id = e.bug_id
              WHERE b.project_id = ?
            ))
         UNION ALL
         SELECT storage_path FROM project_documents WHERE project_id = ?
         UNION ALL
         SELECT logo_path AS storage_path FROM projects WHERE id = ? AND logo_path != ''`
      )
      .all(projectId, projectId, projectId, projectId) as { storage_path: string }[];
    files.push(...captureFilePathsForProject(projectId));
    files.push(...testStepImagePaths(projectId));
    db.prepare(
      `DELETE FROM attachments
       WHERE (owner_type = 'bug' AND owner_id IN (SELECT id FROM bugs WHERE project_id = ?))
          OR (owner_type = 'status_event' AND owner_id IN (
            SELECT e.id FROM bug_status_events e
            JOIN bugs b ON b.id = e.bug_id
            WHERE b.project_id = ?
          ))`
    ).run(projectId, projectId);
    db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
    return files.map((f) => f.storage_path);
  })();

  unlinkStoredPaths(paths);
}

export function getProject(identity: Identity, projectId: number) {
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
  const project = getDb()
    .prepare("SELECT * FROM projects WHERE id = ?")
    .get(projectId) as ProjectRow | undefined;
  if (!project) throw new Error("项目不存在");
  return project;
}

export function updateProject(
  identity: Identity,
  projectId: number,
  data: { name?: string; description?: string; code?: string } & Partial<ProjectProfile>
) {
  if (!requirePermission(identity, "handbook.edit")) throw new Error("需要管理员权限");
  const existing = getProject(identity, projectId);
  const name = (data.name === undefined ? existing.name : data.name).trim();
  if (!name) throw new Error("项目名称必填");
  const description = (data.description ?? existing.description).trim();
  const code =
    data.code === undefined
      ? existing.code
      : assertUsableCode(data.code, takenProjectCodes(projectId));
  const profile = applyProfilePatch(profileFromRow(existing), data);
  const legacyEnv: Partial<Record<"dev_url" | "test_url" | "prod_url" | "verify_env", string>> = {};
  if (Object.prototype.hasOwnProperty.call(data, "dev_url")) legacyEnv.dev_url = profile.dev_url;
  if (Object.prototype.hasOwnProperty.call(data, "test_url")) legacyEnv.test_url = profile.test_url;
  if (Object.prototype.hasOwnProperty.call(data, "prod_url")) legacyEnv.prod_url = profile.prod_url;
  if (Object.prototype.hasOwnProperty.call(data, "verify_env")) legacyEnv.verify_env = profile.verify_env;
  getDb().transaction(() => {
    getDb()
      .prepare(
        `UPDATE projects SET
          name = ?, code = ?, description = ?,
          product_manager = ?, experience_officer = ?,
          github_url = ?, default_branch = ?, tech_stack = ?,
          design_url = ?, docs_url = ?,
          dev_url = ?, test_url = ?, prod_url = ?,
          verify_env = ?, agent_notes = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        name,
        code,
        description,
        profile.product_manager,
        profile.experience_officer,
        profile.github_url,
        profile.default_branch,
        profile.tech_stack,
        profile.design_url,
        profile.docs_url,
        profile.dev_url,
        profile.test_url,
        profile.prod_url,
        profile.verify_env,
        profile.agent_notes,
        nowIso(),
        projectId
      );
    syncLegacyEnvironments(projectId, legacyEnv);
  })();
  return getProject(identity, projectId);
}

export function listMembers(identity: Identity, projectId: number) {
  getProject(identity, projectId);
  if (!requirePermission(identity, "members.manage")) throw new Error("需要管理员权限");
  return getDb()
    .prepare(
      `SELECT u.id, u.username, pm.role, u.role AS account_role, u.active
       FROM project_members pm JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ?
       ORDER BY u.username`
    )
    .all(projectId) as {
    id: number;
    username: string;
    role: ProjectRole;
    account_role: string;
    active: number;
  }[];
}

function assertProjectRole(role: string): ProjectRole {
  if (role === "user" || role === "admin") return role;
  throw new Error("项目角色无效");
}

export function addMember(
  identity: Identity,
  projectId: number,
  userId: number,
  role: string = "user"
) {
  getProject(identity, projectId);
  if (!requirePermission(identity, "members.manage")) throw new Error("需要管理员权限");
  const projectRole = assertProjectRole(role);
  const user = getDb().prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) throw new Error("用户不存在");
  try {
    getDb()
      .prepare(
        "INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)"
      )
      .run(projectId, userId, projectRole);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE/i.test(message)) throw new Error("已是成员，请改用角色变更");
    throw error;
  }
  getDb()
    .prepare("UPDATE projects SET updated_at = ? WHERE id = ?")
    .run(nowIso(), projectId);
}

export function updateMemberRole(
  identity: Identity,
  projectId: number,
  userId: number,
  role: string
) {
  getProject(identity, projectId);
  if (!requirePermission(identity, "members.manage")) throw new Error("需要管理员权限");
  const projectRole = assertProjectRole(role);
  const info = getDb()
    .prepare(
      "UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?"
    )
    .run(projectRole, projectId, userId);
  if (info.changes === 0) throw new Error("该用户不是项目成员");
  getDb()
    .prepare("UPDATE projects SET updated_at = ? WHERE id = ?")
    .run(nowIso(), projectId);
}

export function removeMember(
  identity: Identity,
  projectId: number,
  userId: number
) {
  getProject(identity, projectId);
  if (!requirePermission(identity, "members.manage")) throw new Error("需要管理员权限");
  getDb()
    .prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?")
    .run(projectId, userId);
}

export function listUsers(identity: Identity) {
  requireAnyPermission(identity, ["users.manage", "users.appoint_superadmin", "members.manage"]);
  return getDb()
    .prepare(`SELECT ${USER_PUBLIC_COLS} FROM users ORDER BY id`)
    .all() as Omit<UserRow, "password_hash">[];
}

export async function createUser(
  identity: Identity,
  data: { username: string; password: string; role: string; email?: string }
) {
  if (!requirePermission(identity, "users.manage")) throw new Error("需要管理员权限");
  assertAssignableRole(identity, data.role);
  assertAccountCredentials(data.username, data.password);
  const email = normalizeUserEmail(data.email);
  const hash = await hashPassword(data.password);
  const t = nowIso();
  try {
    const info = getDb()
      .prepare(
        `INSERT INTO users (username, password_hash, email, role, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(data.username.trim(), hash, email, data.role, t, t);
    return getDb()
      .prepare(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE id = ?`)
      .get(info.lastInsertRowid) as Omit<UserRow, "password_hash">;
  } catch {
    throw new Error("用户名已存在");
  }
}

export function setUserActive(
  identity: Identity,
  userId: number,
  active: boolean
) {
  if (!requirePermission(identity, "users.manage")) throw new Error("需要管理员权限");
  if (identity.kind === "user" && identity.userId === userId && !active) {
    throw new Error("不能禁用当前登录账号");
  }
  const user = getUserOrThrow(userId);
  assertCanTouchUser(identity, user);
  if (
    !active &&
    user.role === "superadmin" &&
    user.active &&
    countActiveSuperAdmins() <= 1
  ) {
    throw new Error("不能取消最后一个超级管理员");
  }
  getDb()
    .prepare("UPDATE users SET active = ?, updated_at = ? WHERE id = ?")
    .run(active ? 1 : 0, nowIso(), userId);
}

function getUserOrThrow(userId: number) {
  const user = getDb()
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId) as UserRow | undefined;
  if (!user) throw new Error("用户不存在");
  return user;
}

function countActiveAdmins() {
  const row = getDb()
    .prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1"
    )
    .get() as { c: number };
  return row.c;
}

function countSuperAdmins() {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'superadmin'")
    .get() as { c: number };
  return row.c;
}

function countActiveSuperAdmins() {
  const row = getDb()
    .prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'superadmin' AND active = 1"
    )
    .get() as { c: number };
  return row.c;
}

function assertAssignableRole(identity: Identity, role: string) {
  if (!permissionsOf(role)) throw new Error("角色无效");
  if (role === "superadmin" && !hasPermission(identity, "users.appoint_superadmin")) {
    throw new Error("无权任命超级管理员");
  }
  if (!canAssignRole(identity, role)) throw new Error("不能分配超出自己权限的角色");
}

function assertCanTouchUser(identity: Identity, user: UserRow) {
  if (user.role === "superadmin") {
    if (!hasPermission(identity, "users.appoint_superadmin")) {
      throw new Error("无权修改超级管理员");
    }
    return;
  }
  if (!canAssignRole(identity, user.role)) throw new Error("无权修改这个账号");
}

export async function updateUser(
  identity: Identity,
  userId: number,
  data: { username?: string; role?: string; password?: string; email?: string }
) {
  if (!requirePermission(identity, "users.manage")) throw new Error("需要管理员权限");
  const user = getUserOrThrow(userId);

  const username =
    data.username !== undefined ? data.username.trim() : user.username;
  const role = data.role !== undefined ? data.role : user.role;
  const email =
    data.email !== undefined
      ? normalizeUserEmail(data.email)
      : (user.email ?? "");
  const password = data.password;

  if (!username) throw new Error("用户名必填");
  assertAssignableRole(identity, role);
  assertCanTouchUser(identity, user);
  if (password !== undefined && password !== "" && password.length < 6) {
    throw new Error("密码至少 6 位");
  }

  if (
    user.role === "superadmin" &&
    role !== "superadmin" &&
    countSuperAdmins() <= 1
  ) {
    throw new Error("不能取消最后一个超级管理员");
  }

  if (
    user.role === "admin" &&
    user.active &&
    role === "user" &&
    countActiveAdmins() <= 1 &&
    countActiveSuperAdmins() === 0
  ) {
    throw new Error("不能取消最后一个管理员");
  }

  const t = nowIso();
  try {
    if (password) {
      const hash = await hashPassword(password);
      getDb()
        .prepare(
          `UPDATE users SET username = ?, email = ?, role = ?, password_hash = ?,
             session_version = session_version + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(username, email, role, hash, t, userId);
    } else {
      getDb()
        .prepare(
          `UPDATE users SET username = ?, email = ?, role = ?, updated_at = ? WHERE id = ?`
        )
        .run(username, email, role, t, userId);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/UNIQUE|unique/i.test(msg)) throw new Error("用户名已存在");
    throw e;
  }

  return getDb()
    .prepare(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE id = ?`)
    .get(userId) as Omit<UserRow, "password_hash">;
}

export function deleteUser(identity: Identity, userId: number) {
  if (!requirePermission(identity, "users.manage")) throw new Error("需要管理员权限");
  if (identity.kind === "user" && identity.userId === userId) {
    throw new Error("不能删除当前登录账号");
  }
  const user = getUserOrThrow(userId);
  assertCanTouchUser(identity, user);
  if (user.role === "superadmin" && countSuperAdmins() <= 1) {
    throw new Error("不能删除最后一个超级管理员");
  }
  if (
    user.role === "admin" &&
    user.active &&
    countActiveAdmins() <= 1 &&
    countActiveSuperAdmins() === 0
  ) {
    throw new Error("不能删除最后一个管理员");
  }

  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE projects
       SET widget_token = NULL, widget_owner_user_id = NULL, updated_at = ?
       WHERE widget_owner_user_id = ?`
    ).run(nowIso(), userId);
    // api_keys.created_by_user_id 无 ON DELETE CASCADE，先清掉
    db.prepare("DELETE FROM api_keys WHERE created_by_user_id = ?").run(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  });
  tx();
}

function parsePriority(raw?: string | null): Priority {
  const value = (raw || "p2") as Priority;
  if (value !== "p1" && value !== "p2" && value !== "p3") {
    throw new Error("优先级无效");
  }
  return value;
}

export type CreatedBug = BugRow & { freshlyCreated: boolean };

function clientRequestKey(raw?: string | null) {
  if (raw == null) return null;
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 80 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("提交标识无效");
  }
  return value;
}

function findBugByClientRequest(
  projectId: number,
  reporter: { type: "user" | "api_key"; id: number },
  requestId: string
) {
  return getDb()
    .prepare(
      `SELECT id FROM bugs
       WHERE project_id = ? AND reporter_type = ? AND reporter_id = ? AND client_request_id = ?`
    )
    .get(projectId, reporter.type, reporter.id, requestId) as { id: number } | undefined;
}

export function createBug(
  identity: Identity,
  data: {
    projectId: number;
    title: string;
    body?: string;
    priority?: Priority;
    evidence?: BugEvidenceInput;
    wakeSource?: WakeSource;
    clientRequestId?: string | null;
    askDraftId?: number | null;
  },
  options?: { deferWake?: boolean; testStepId?: number }
): CreatedBug {
  getProject(identity, data.projectId);
  if (!hasPermission(identity, "bugs.report")) throw new Error("没有提报权限");
  if (data.askDraftId) assertOpenAskDraft(identity, data.projectId, data.askDraftId);
  if (options?.testStepId != null) {
    assertTestStepLink(identity, data.projectId, options.testStepId);
  }
  const title = data.title.trim();
  if (!title) throw new Error("标题必填");
  if (title.length > BUG_TITLE_MAX) throw new Error(`标题不能超过 ${BUG_TITLE_MAX} 字`);
  const body = data.body?.trim() || "";
  if (body.length > BUG_BODY_MAX) throw new Error(`描述不能超过 ${BUG_BODY_MAX} 字`);
  const priority = parsePriority(data.priority);
  const evidence = data.evidence ? parseBugEvidence(data.evidence) : null;
  const requestId = clientRequestKey(data.clientRequestId);
  const t = nowIso();
  const reporter =
    identity.kind === "user"
      ? { type: "user" as const, id: identity.userId }
      : { type: "api_key" as const, id: identity.apiKeyId };
  const insert = getDb().transaction(() => {
    if (requestId) {
      const prior = findBugByClientRequest(data.projectId, reporter, requestId);
      if (prior) return { id: prior.id, created: false };
    }
    const project = getDb()
      .prepare("SELECT code FROM projects WHERE id = ?")
      .get(data.projectId) as { code: string } | undefined;
    if (!project?.code) throw new Error("项目缺少缩写");
    const ymd = shanghaiYymmdd(t);
    if (!ymd) throw new Error("创建时间无效");
    const existing = (
      getDb()
        .prepare("SELECT public_id FROM bugs WHERE public_id GLOB ?")
        .all(`${project.code}${ymd}*`) as { public_id: string }[]
    ).map((row) => row.public_id);
    const publicId = nextPublicId(project.code, t, existing);
    const info = getDb()
      .prepare(
        `INSERT INTO bugs (
           project_id, public_id, title, body, priority, status,
           reporter_type, reporter_id, created_at, updated_at, client_request_id
         )
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`
      )
      .run(
        data.projectId,
        publicId,
        title,
        body,
        priority,
        reporter.type,
        reporter.id,
        t,
        t,
        requestId
      );
    const id = Number(info.lastInsertRowid);
    getDb()
      .prepare(
        `INSERT INTO bug_status_events
           (bug_id, from_status, to_status, actor_type, actor_id, note, kind, created_at)
         VALUES (?, NULL, 'pending', ?, ?, ?, 'transition', ?)`
      )
      .run(id, reporter.type, reporter.id, "创建报障", t);
    if (evidence) {
      getDb()
        .prepare(
          `UPDATE bugs
           SET quote = ?, steps_json = ?, evidence_sec = ?, strokes_json = ?, confidence = ?,
               open_question = ?, source_url = ?, capture_session_id = ?
           WHERE id = ?`
        )
        .run(
          evidence.quote,
          JSON.stringify(evidence.steps),
          evidence.evidenceSec,
          JSON.stringify(evidence.strokes),
          evidence.confidence,
          evidence.openQuestion,
          evidence.sourceUrl,
          evidence.captureSessionId,
          id
        );
      if (evidence.attachmentIds.length) {
        claimStagedUploads(getDb(), identity, data.projectId, id, evidence.attachmentIds);
      }
    }
    getDb()
      .prepare("UPDATE projects SET updated_at = ? WHERE id = ?")
      .run(t, data.projectId);
    if (options?.testStepId != null) {
      writeTestStepLink(identity, data.projectId, options.testStepId, id);
    }
    return { id, created: true };
  });
  let bugId = 0;
  let created = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = insert.immediate();
      bugId = result.id;
      created = result.created;
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (requestId) {
        const prior = findBugByClientRequest(data.projectId, reporter, requestId);
        if (prior) {
          bugId = prior.id;
          created = false;
          break;
        }
      }
      if (!/UNIQUE/i.test(message) || attempt === 2) throw error;
    }
  }
  if (created && data.askDraftId) submitAskDraft(identity, data.projectId, data.askDraftId, bugId);
  const bug = getBug(identity, bugId);
  const source = wakeSourceFor(identity, data.wakeSource);
  if (
    created &&
    !options?.deferWake &&
    wakesOnCreate(readBehavior(data.projectId), source)
  ) {
    try {
      scheduleAgentWake(bug, "created");
    } catch (error) {
      console.error("dispatch schedule failed", error instanceof Error ? error.message : error);
    }
  }
  return Object.assign(bug, { freshlyCreated: created });
}

export const BUG_SORT_KEYS = [
  "id",
  "priority",
  "title",
  "status",
  "product_review",
  "reporter",
  "handler",
  "created",
  "updated",
] as const;
export type BugSortKey = (typeof BUG_SORT_KEYS)[number];
export type SortDir = "asc" | "desc";

/** List-column labels for the latest product-manager decision on a bug. */
export const PRODUCT_REVIEW_LABEL = {
  pending: "待确认",
  accepted: "可以做",
  declined: "不做",
} as const;
export type ProductReviewKey = keyof typeof PRODUCT_REVIEW_LABEL;

export type BugFilters = {
  status?: BugStatus;
  priority?: Priority;
  q?: string;
  reporter?: string;
  sort?: string | null;
  dir?: string | null;
};

export type BugListItem = BugRow & {
  reporter_label: string;
  handler_label: string | null;
  /** Latest product confirmation: 待确认 / 可以做 / 不做; null when never requested. */
  product_review_label: string | null;
};

const REPORTER_LABEL_SQL = `CASE
  WHEN b.reporter_type = 'user' THEN COALESCE(u.username, '已删除用户 #' || b.reporter_id)
  ELSE COALESCE('Key:' || k.name, '已删除 Key #' || b.reporter_id)
END`;

/** Fixer statuses. Publishing moves a bug to awaiting_confirm and must not replace the fixer. */
const HANDLER_EVENT_STATUSES_SQL =
  "'fixing', 'needs_info', 'needs_product', 'ready_to_release', 'invalid'";

const HANDLER_LABEL_SQL = `CASE
  WHEN b.status = 'pending' OR h.id IS NULL THEN NULL
  WHEN h.actor_type = 'user' THEN COALESCE(hu.username, '已删除用户 #' || h.actor_id)
  ELSE COALESCE('Key:' || hk.name, '已删除 Key #' || h.actor_id)
END`;

/** Latest leave from needs_product → fixing (可以做) or invalid (不做); pending while still waiting. */
const PRODUCT_REVIEW_LABEL_SQL = `CASE
  WHEN b.status = 'needs_product' THEN '${PRODUCT_REVIEW_LABEL.pending}'
  ELSE (
    SELECT CASE e.to_status
      WHEN 'fixing' THEN '${PRODUCT_REVIEW_LABEL.accepted}'
      WHEN 'invalid' THEN '${PRODUCT_REVIEW_LABEL.declined}'
      ELSE NULL
    END
    FROM bug_status_events e
    WHERE e.bug_id = b.id
      AND e.from_status = 'needs_product'
      AND e.kind = 'transition'
    ORDER BY e.id DESC
    LIMIT 1
  )
END`;

const BUG_ORDER_SQL: Record<BugSortKey, string> = {
  id: "b.public_id",
  priority: "b.priority",
  title: "b.title COLLATE NOCASE",
  status: `CASE b.status
    WHEN 'pending' THEN 0
    WHEN 'fixing' THEN 1
    WHEN 'needs_info' THEN 2
    WHEN 'needs_product' THEN 3
    WHEN 'ready_to_release' THEN 4
    WHEN 'awaiting_confirm' THEN 5
    WHEN 'confirmed' THEN 6
    WHEN 'acknowledged' THEN 7
    WHEN 'invalid' THEN 8
    ELSE 8 END`,
  product_review: `CASE (${PRODUCT_REVIEW_LABEL_SQL})
    WHEN '${PRODUCT_REVIEW_LABEL.pending}' THEN 0
    WHEN '${PRODUCT_REVIEW_LABEL.accepted}' THEN 1
    WHEN '${PRODUCT_REVIEW_LABEL.declined}' THEN 3
    ELSE 2 END`,
  reporter: `(${REPORTER_LABEL_SQL}) COLLATE NOCASE`,
  handler: `COALESCE(${HANDLER_LABEL_SQL}, '') COLLATE NOCASE`,
  created: "b.created_at",
  updated: "b.updated_at",
};

export function resolveBugSort(
  sort?: string | null,
  dir?: string | null
): { sort: BugSortKey; dir: SortDir } {
  const key: BugSortKey = (BUG_SORT_KEYS as readonly string[]).includes(sort || "")
    ? (sort as BugSortKey)
    : "updated";
  if (dir === "asc" || dir === "desc") return { sort: key, dir };
  return {
    sort: key,
    dir: key === "updated" || key === "created" || key === "id" ? "desc" : "asc",
  };
}

function likeContains(raw: string) {
  return `%${raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function parseReporterFilter(raw?: string) {
  if (!raw) return null;
  const [type, idText] = raw.split(":");
  if ((type !== "user" && type !== "api_key") || !/^\d+$/.test(idText || "")) return null;
  return { type, id: Number(idText) };
}

export function listProjectReporters(identity: Identity, projectId: number) {
  getProject(identity, projectId);
  return getDb()
    .prepare(
      `SELECT b.reporter_type AS reporter_type,
              b.reporter_id AS reporter_id,
              ${REPORTER_LABEL_SQL} AS reporter_label
       FROM bugs b
       LEFT JOIN users u ON b.reporter_type = 'user' AND u.id = b.reporter_id
       LEFT JOIN api_keys k ON b.reporter_type = 'api_key' AND k.id = b.reporter_id
       WHERE b.project_id = ?
       GROUP BY b.reporter_type, b.reporter_id
       ORDER BY reporter_label COLLATE NOCASE`
    )
    .all(projectId) as {
    reporter_type: "user" | "api_key";
    reporter_id: number;
    reporter_label: string;
  }[];
}

export function listBugs(
  identity: Identity,
  projectId: number,
  filters: BugFilters = {}
) {
  getProject(identity, projectId);
  const where = ["b.project_id = ?"];
  const params: (string | number)[] = [projectId];
  if (filters.status) {
    where.push("b.status = ?");
    params.push(filters.status);
  }
  if (filters.priority) {
    where.push("b.priority = ?");
    params.push(filters.priority);
  }
  if (filters.q?.trim()) {
    where.push("(b.title LIKE ? ESCAPE '\\' OR b.public_id LIKE ? ESCAPE '\\')");
    const term = likeContains(filters.q.trim());
    params.push(term, term);
  }
  const reporter = parseReporterFilter(filters.reporter);
  if (reporter) {
    where.push("b.reporter_type = ? AND b.reporter_id = ?");
    params.push(reporter.type, reporter.id);
  }
  const orderSql = listBugOrderSql(filters.sort, filters.dir);
  return getDb()
    .prepare(
      `SELECT b.*, ${REPORTER_LABEL_SQL} AS reporter_label, ${HANDLER_LABEL_SQL} AS handler_label,
              ${PRODUCT_REVIEW_LABEL_SQL} AS product_review_label
       FROM bugs b
       LEFT JOIN users u ON b.reporter_type = 'user' AND u.id = b.reporter_id
       LEFT JOIN api_keys k ON b.reporter_type = 'api_key' AND k.id = b.reporter_id
       LEFT JOIN bug_status_events h ON h.id = (
         SELECT e.id FROM bug_status_events e
         WHERE e.bug_id = b.id
           AND e.to_status IN (${HANDLER_EVENT_STATUSES_SQL})
           AND IFNULL(e.kind, 'transition') = 'transition'
         ORDER BY e.id DESC
         LIMIT 1
       )
       LEFT JOIN users hu ON h.actor_type = 'user' AND hu.id = h.actor_id
       LEFT JOIN api_keys hk ON h.actor_type = 'api_key' AND hk.id = h.actor_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${orderSql}`
    )
    .all(...params) as BugListItem[];
}

const OPEN_FIRST_SQL =
  "CASE WHEN b.status IN ('confirmed', 'acknowledged', 'invalid') THEN 1 ELSE 0 END ASC";

function listBugOrderSql(sort?: string | null, dir?: string | null) {
  // 未结案永远在已结案上面；默认再按更新时间由近到远。点表头换列时仍先未结案后结案。
  if (!sort) {
    return `${OPEN_FIRST_SQL}, b.updated_at DESC, b.id DESC`;
  }
  const order = resolveBugSort(sort, dir);
  const sqlDir = order.dir === "asc" ? "ASC" : "DESC";
  return `${OPEN_FIRST_SQL}, ${BUG_ORDER_SQL[order.sort]} ${sqlDir}, b.id ${sqlDir}`;
}

export function deleteBug(identity: Identity, bugId: number) {
  if (!hasPermission(identity, "bugs.delete")) throw new Error("无权删除报障");
  const bug = getBug(identity, bugId);
  const db = getDb();
  const paths = db.transaction(() => {
    const files = db
      .prepare(
        `SELECT storage_path FROM attachments
         WHERE (owner_type = 'bug' AND owner_id = ?)
            OR (owner_type = 'status_event' AND owner_id IN (
              SELECT id FROM bug_status_events WHERE bug_id = ?
            ))`
      )
      .all(bugId, bugId) as { storage_path: string }[];
    db.prepare(
      `DELETE FROM attachments
       WHERE (owner_type = 'bug' AND owner_id = ?)
          OR (owner_type = 'status_event' AND owner_id IN (
            SELECT id FROM bug_status_events WHERE bug_id = ?
          ))`
    ).run(bugId, bugId);
    db.prepare("DELETE FROM bugs WHERE id = ?").run(bugId);
    db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(
      nowIso(),
      bug.project_id
    );
    return files.map((f) => f.storage_path);
  })();

  unlinkStoredPaths(paths);
}

export function getBug(identity: Identity, bugId: number) {
  const bug = getDb().prepare("SELECT * FROM bugs WHERE id = ?").get(bugId) as
    | BugRow
    | undefined;
  if (!bug) throw new Error("报障不存在");
  getProject(identity, bug.project_id);
  return bug;
}

export function updateBugPriority(
  identity: Identity,
  bugId: number,
  priority: Priority
) {
  const next = parsePriority(priority);
  const bug = getBug(identity, bugId);
  if (
    !isProjectAdmin(identity, bug.project_id) &&
    !hasPermission(identity, "bugs.accept")
  ) {
    throw new Error("需要管理员权限");
  }
  getDb()
    .prepare("UPDATE bugs SET priority = ?, updated_at = ? WHERE id = ?")
    .run(next, nowIso(), bug.id);
  return getBug(identity, bugId);
}

export function getBugEvents(identity: Identity, bugId: number) {
  getBug(identity, bugId);
  return getDb()
    .prepare(
      "SELECT * FROM bug_status_events WHERE bug_id = ? ORDER BY created_at ASC, id ASC"
    )
    .all(bugId) as StatusEventRow[];
}

export function getAttachments(
  ownerType: "bug" | "status_event",
  ownerId: number
) {
  return getDb()
    .prepare(
      "SELECT * FROM attachments WHERE owner_type = ? AND owner_id = ? ORDER BY id"
    )
    .all(ownerType, ownerId) as AttachmentRow[];
}

function boundedNote(note?: string | null) {
  const text = note?.trim() ?? "";
  if (text.length > BUG_BODY_MAX) throw new Error(`说明不能超过 ${BUG_BODY_MAX} 字`);
  return text;
}

function lastRequestInfoFrom(bugId: number) {
  const row = getDb()
    .prepare(
      `SELECT from_status FROM bug_status_events
       WHERE bug_id = ?
         AND IFNULL(kind, 'transition') = 'transition'
         AND to_status = 'needs_info'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(bugId) as { from_status: BugStatus } | undefined;
  return row?.from_status ?? null;
}

function workflowGate(identity: Identity, projectId: number) {
  const asAdmin = isProjectAdmin(identity, projectId);
  const adminActions = new Set<TransitionAction>();
  if (!asAdmin && canAccessProject(identity, projectId)) {
    const grant = (permission: "bugs.accept" | "bugs.invalid" | "bugs.product", actions: TransitionAction[]) => {
      if (!hasPermission(identity, permission)) return;
      for (const action of actions) adminActions.add(action);
    };
    grant("bugs.accept", ["start_fix", "submit_fix", "request_info", "withdraw_fix"]);
    grant("bugs.invalid", ["mark_invalid", "reopen_invalid"]);
    grant("bugs.product", ["request_product", "decline_product", "accept_product"]);
  }
  return { asAdmin, adminActions };
}

export function transitionBug(
  identity: Identity,
  bugId: number,
  action: TransitionAction,
  note?: string | null,
  files: { filename: string; buffer: Buffer }[] = []
) {
  const bug = getBug(identity, bugId);
  const noteText = boundedNote(note);
  const gate = workflowGate(identity, bug.project_id);
  const result = validateTransition({
    action,
    from: bug.status,
    identity,
    reporterType: bug.reporter_type,
    reporterId: bug.reporter_id,
    note: noteText,
    asAdmin: gate.asAdmin,
    adminActions: gate.adminActions,
    requestInfoFrom: action === "provide_info" ? lastRequestInfoFrom(bugId) : undefined,
    asReporter: actsAsReporter(identity, bug.project_id, bug.reporter_type, bug.reporter_id),
    reporterGone: !reporterStillPresent(bug.reporter_type, bug.reporter_id),
  });
  if (!result.ok) throw new Error(result.error);
  if (files.length > 20) throw new Error("单条附件不能超过 20 个");
  const written = files.map((file) =>
    writeAttachmentFile(`status_event/${bugId}`, file.filename, file.buffer)
  );
  const t = nowIso();
  const actor = actorFromIdentity(identity);
  const tx = getDb().transaction(() => {
    const current = getDb()
      .prepare("SELECT status FROM bugs WHERE id = ?")
      .get(bugId) as { status: string } | undefined;
    if (!current || current.status !== bug.status) {
      throw new Error("报障状态已变化，请刷新后再试");
    }
    const updated = getDb()
      .prepare("UPDATE bugs SET status = ?, updated_at = ? WHERE id = ? AND status = ?")
      .run(result.to, t, bugId, bug.status);
    if (updated.changes !== 1) throw new Error("报障状态已变化，请刷新后再试");
    const info = getDb()
      .prepare(
        `INSERT INTO bug_status_events
           (bug_id, from_status, to_status, actor_type, actor_id, note, kind, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'transition', ?)`
      )
      .run(
        bugId,
        bug.status,
        result.to,
        actor.actorType,
        actor.actorId,
        noteText || ACTION_LABEL[action],
        t
      );
    const eventId = Number(info.lastInsertRowid);
    const insertFile = getDb().prepare(
      `INSERT INTO attachments (owner_type, owner_id, filename, mime, size, storage_path, created_at)
       VALUES ('status_event', ?, ?, ?, ?, ?, ?)`
    );
    for (const file of written) {
      insertFile.run(eventId, file.filename, file.mime, file.size, file.rel, t);
    }
    if (action === "accept_product" || action === "decline_product") {
      const actorName = identity.kind === "user" ? identity.username : identity.name;
      recordProductDecision({
        projectId: bug.project_id,
        bugId,
        sourceEventId: eventId,
        publicId: bug.public_id,
        title: bug.title,
        conclusion: action === "accept_product" ? "accept" : "decline",
        note: noteText,
        actorType: actor.actorType,
        actorId: actor.actorId,
        actorLabel: actorName,
        createdAt: t,
      });
    }
    return eventId;
  });
  let eventId = 0;
  try {
    eventId = tx.immediate();
  } catch (error) {
    for (const file of written) discardAttachmentFile(file.rel);
    throw error;
  }
  const updated = getBug(identity, bugId);
  const wakeActor = identity.kind === "api_key" ? "api_key" : "user";
  const allowed = new Set(readBehavior(bug.project_id).wakeActions);
  if (shouldWakeOnAction(action, updated.status, wakeActor, allowed)) {
    try {
      scheduleAgentWake(updated, action as DispatchReason);
    } catch (error) {
      console.error("dispatch schedule failed", error instanceof Error ? error.message : error);
    }
  }
  return { bug: updated, eventId };
}

export function canAddSupplement(identity: Identity, bug: BugRow) {
  if (isProjectAdmin(identity, bug.project_id)) return true;
  if (!hasPermission(identity, "bugs.report") && !hasPermission(identity, "bugs.verify")) {
    return false;
  }
  return (
    (bug.status === "pending" || bug.status === "needs_product") &&
    actsAsReporter(identity, bug.project_id, bug.reporter_type, bug.reporter_id)
  );
}

export function addBugSupplement(
  identity: Identity,
  bugId: number,
  note: string
) {
  const text = boundedNote(note);
  if (!text) throw new Error("请填写补充说明");
  const bug = getBug(identity, bugId);
  if (!canAddSupplement(identity, bug)) {
    throw new Error(
      isProjectAdmin(identity, bug.project_id)
        ? "当前状态不能补充说明"
        : "只有待处理或待产品经理确认时，原报障人或接手人才能补充说明；接单后请用要求补充流程"
    );
  }
  const t = nowIso();
  const actor = actorFromIdentity(identity);
  const eventId = getDb()
    .prepare(
      `INSERT INTO bug_status_events
         (bug_id, from_status, to_status, actor_type, actor_id, note, kind, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'supplement', ?)`
    )
    .run(
      bugId,
      bug.status,
      bug.status,
      actor.actorType,
      actor.actorId,
      text,
      t
    ).lastInsertRowid;
  getDb()
    .prepare("UPDATE bugs SET updated_at = ? WHERE id = ?")
    .run(t, bugId);
  const updated = getBug(identity, bugId);
  const behavior = readBehavior(bug.project_id);
  if (
    behavior.wakeActions.includes("supplement") &&
    shouldWakeOnSupplement(updated.status, identity)
  ) {
    try {
      scheduleAgentWake(updated, "supplement");
    } catch (error) {
      console.error("dispatch schedule failed", error instanceof Error ? error.message : error);
    }
  }
  return { bug: updated, eventId: Number(eventId) };
}

export function bugActions(identity: Identity, bug: BugRow) {
  const gate = workflowGate(identity, bug.project_id);
  return allowedActions(
    identity,
    bug.status,
    bug.reporter_type,
    bug.reporter_id,
    gate.asAdmin,
    gate.adminActions,
    actsAsReporter(identity, bug.project_id, bug.reporter_type, bug.reporter_id)
  );
}

export function bugWaitingLabel(bug: {
  project_id: number;
  reporter_type: ActorType;
  reporter_id: number;
  reporter_label?: string;
}) {
  const reporterLabel =
    bug.reporter_label || resolveActorLabel(bug.reporter_type, bug.reporter_id);
  return standInLabel(bug.project_id, bug.reporter_type, bug.reporter_id, reporterLabel);
}

export function projectStats(
  identity: Identity,
  projectId: number,
  days: 7 | 30 | 90 = 30
) {
  getProject(identity, projectId);
  const counts = getDb()
    .prepare(
      `SELECT status, COUNT(*) AS c FROM bugs WHERE project_id = ? GROUP BY status`
    )
    .all(projectId) as { status: BugStatus; c: number }[];
  const byStatus = emptyStatusCounts();
  let total = 0;
  for (const row of counts) {
    byStatus[row.status] = row.c;
    total += row.c;
  }

  const daysList = recentShanghaiDateKeys(days);
  const sinceIso = shanghaiDayStartIso(daysList[0]);

  const createdSeries = getDb()
    .prepare(
      `SELECT ${shanghaiDaySql("created_at")} AS day, COUNT(*) AS c
       FROM bugs WHERE project_id = ? AND created_at >= ?
       GROUP BY day ORDER BY day`
    )
    .all(projectId, sinceIso) as { day: string; c: number }[];

  // GROUP BY 必须用 e.to_status：bugs 表也有 status 列，写成 status 会误分组
  const inflowSeries = getDb()
    .prepare(
      `SELECT ${shanghaiDaySql("e.created_at")} AS day, e.to_status AS to_status, COUNT(*) AS c
       FROM bug_status_events e
       JOIN bugs b ON b.id = e.bug_id
       WHERE b.project_id = ? AND e.created_at >= ? AND e.from_status IS NOT NULL
         AND IFNULL(e.kind, 'transition') = 'transition'
       GROUP BY day, e.to_status
       ORDER BY day`
    )
    .all(projectId, sinceIso) as {
    day: string;
    to_status: BugStatus;
    c: number;
  }[];

  const createdMap = Object.fromEntries(createdSeries.map((r) => [r.day, r.c]));
  const created = daysList.map((day) => ({ day, count: createdMap[day] || 0 }));

  const inflow: Record<string, Record<BugStatus, number>> = {};
  for (const day of daysList) {
    inflow[day] = emptyStatusCounts();
  }
  for (const row of inflowSeries) {
    if (!inflow[row.day]) continue;
    inflow[row.day][row.to_status] = row.c;
  }

  const reporterRows = getDb()
    .prepare(
      `SELECT ${shanghaiDaySql("b.created_at")} AS day,
              b.reporter_type AS actor_type,
              b.reporter_id AS actor_id,
              MAX(CASE
                WHEN b.reporter_type = 'user' THEN COALESCE(u.username, '已删除用户 #' || b.reporter_id)
                ELSE COALESCE('Key:' || k.name, '已删除 Key #' || b.reporter_id)
              END) AS label,
              COUNT(*) AS c
       FROM bugs b
       LEFT JOIN users u ON b.reporter_type = 'user' AND u.id = b.reporter_id
       LEFT JOIN api_keys k ON b.reporter_type = 'api_key' AND k.id = b.reporter_id
       WHERE b.project_id = ? AND b.created_at >= ?
       GROUP BY day, b.reporter_type, b.reporter_id`
    )
    .all(projectId, sinceIso) as ActorDayRow[];

  const actorRows = getDb()
    .prepare(
      `SELECT ${shanghaiDaySql("e.created_at")} AS day,
              e.actor_type AS actor_type,
              e.actor_id AS actor_id,
              MAX(CASE
                WHEN e.actor_type = 'user' THEN COALESCE(u.username, '已删除用户 #' || e.actor_id)
                ELSE COALESCE('Key:' || k.name, '已删除 Key #' || e.actor_id)
              END) AS label,
              COUNT(*) AS c
       FROM bug_status_events e
       JOIN bugs b ON b.id = e.bug_id
       LEFT JOIN users u ON e.actor_type = 'user' AND u.id = e.actor_id
       LEFT JOIN api_keys k ON e.actor_type = 'api_key' AND k.id = e.actor_id
       WHERE b.project_id = ? AND e.created_at >= ? AND e.from_status IS NOT NULL
         AND IFNULL(e.kind, 'transition') = 'transition'
       GROUP BY day, e.actor_type, e.actor_id`
    )
    .all(projectId, sinceIso) as ActorDayRow[];

  return {
    total,
    byStatus,
    labels: STATUS_LABEL,
    created,
    inflow: daysList.map((day) => ({ day, ...inflow[day] })),
    createdByReporter: personSeries(reporterRows, daysList),
    movedByActor: personSeries(actorRows, daysList),
    days,
  };
}

type ActorDayRow = {
  day: string;
  actor_type: "user" | "api_key";
  actor_id: number;
  label: string;
  c: number;
};

const PERSON_SERIES_CAP = 6;

function personSeries(rows: ActorDayRow[], daysList: string[]): DayCountSeries[] {
  const dayIndex = new Map(daysList.map((day, index) => [day, index]));
  const people = new Map<
    string,
    { label: string; total: number; counts: number[] }
  >();
  for (const row of rows) {
    const index = dayIndex.get(row.day);
    if (index === undefined) continue;
    const key = `${row.actor_type}:${row.actor_id}`;
    let person = people.get(key);
    if (!person) {
      person = { label: row.label, total: 0, counts: daysList.map(() => 0) };
      people.set(key, person);
    }
    person.counts[index] += row.c;
    person.total += row.c;
  }

  const ranked = [...people.entries()].sort(
    (a, b) => b[1].total - a[1].total || a[1].label.localeCompare(b[1].label, "zh")
  );
  const head = ranked.slice(0, PERSON_SERIES_CAP);
  const tail = ranked.slice(PERSON_SERIES_CAP);
  const series: DayCountSeries[] = head.map(([key, person]) => ({
    key,
    label: person.label,
    counts: person.counts,
  }));
  if (tail.length) {
    const counts = daysList.map((_, index) =>
      tail.reduce((sum, [, person]) => sum + person.counts[index], 0)
    );
    series.push({ key: "other", label: "其他", counts });
  }
  return series;
}

const BUG_STATUSES: BugStatus[] = [
  "pending",
  "fixing",
  "needs_info",
  "needs_product",
  "ready_to_release",
  "awaiting_confirm",
  "confirmed",
  "acknowledged",
  "invalid",
];

function emptyStatusCounts(): StatusCounts {
  return {
    pending: 0,
    fixing: 0,
    needs_info: 0,
    needs_product: 0,
    ready_to_release: 0,
    awaiting_confirm: 0,
    confirmed: 0,
    acknowledged: 0,
    invalid: 0,
  };
}

function isBugStatus(value: string): value is BugStatus {
  return (BUG_STATUSES as string[]).includes(value);
}

function countTotal(counts: StatusCounts) {
  return (
    counts.pending +
    counts.fixing +
    counts.needs_info +
    counts.needs_product +
    counts.ready_to_release +
    counts.awaiting_confirm +
    counts.confirmed +
    counts.acknowledged +
    counts.invalid
  );
}

function countAdopted(counts: StatusCounts) {
  return (
    counts.fixing +
    counts.ready_to_release +
    counts.awaiting_confirm +
    counts.confirmed
  );
}

export function parseAnalyticsRange(raw: string | undefined): AnalyticsRange {
  if (raw === "7" || raw === "30" || raw === "90") {
    return Number(raw) as 7 | 30 | 90;
  }
  return "all";
}

function analyticsSince(range: AnalyticsRange) {
  if (range === "all") return null;
  const days = recentShanghaiDateKeys(range);
  return shanghaiDayStartIso(days[0]);
}

export function reporterAnalytics(
  identity: Identity,
  range: AnalyticsRange = "all"
): ReporterAnalytics {
  if (!requirePermission(identity, "admin.enter")) throw new Error("需要管理员权限");
  const since = analyticsSince(range);
  const grouped = getDb()
    .prepare(
      `SELECT b.reporter_type AS reporter_type,
              b.reporter_id AS reporter_id,
              b.project_id AS project_id,
              p.name AS project_name,
              b.status AS status,
              COUNT(*) AS c
       FROM bugs b
       JOIN projects p ON p.id = b.project_id
       WHERE (? IS NULL OR b.created_at >= ?)
       GROUP BY b.reporter_type, b.reporter_id, b.project_id, p.name, b.status`
    )
    .all(since, since) as {
    reporter_type: "user" | "api_key";
    reporter_id: number;
    project_id: number;
    project_name: string;
    status: string;
    c: number;
  }[];

  const users = getDb()
    .prepare("SELECT id, username, active FROM users")
    .all() as { id: number; username: string; active: number }[];
  const keys = getDb()
    .prepare("SELECT id, name, disabled_at, revoked_at FROM api_keys")
    .all() as {
    id: number;
    name: string;
    disabled_at: string | null;
    revoked_at: string | null;
  }[];

  const byReporter = new Map<
    string,
    {
      reporterType: "user" | "api_key";
      reporterId: number;
      name: string;
      presence: ReporterPresence;
      counts: StatusCounts;
      projects: Map<number, ReporterProjectStat>;
    }
  >();

  function reporterKey(type: "user" | "api_key", id: number) {
    return `${type}:${id}`;
  }

  function ensureReporter(type: "user" | "api_key", id: number) {
    const key = reporterKey(type, id);
    const existing = byReporter.get(key);
    if (existing) return existing;
    const created = {
      reporterType: type,
      reporterId: id,
      name: type === "user" ? `已删除用户 #${id}` : `已删除 Key #${id}`,
      presence: "missing" as ReporterPresence,
      counts: emptyStatusCounts(),
      projects: new Map<number, ReporterProjectStat>(),
    };
    byReporter.set(key, created);
    return created;
  }

  for (const user of users) {
    const row = ensureReporter("user", user.id);
    row.name = user.username;
    row.presence = user.active ? "active" : "disabled";
  }
  for (const key of keys) {
    const row = ensureReporter("api_key", key.id);
    row.name = key.name;
    row.presence = key.revoked_at
      ? "revoked"
      : key.disabled_at
        ? "disabled"
        : "active";
  }

  const totals = emptyStatusCounts();
  for (const row of grouped) {
    if (!isBugStatus(row.status)) continue;
    const reporter = ensureReporter(row.reporter_type, row.reporter_id);
    reporter.counts[row.status] += row.c;
    totals[row.status] += row.c;
    let project = reporter.projects.get(row.project_id);
    if (!project) {
      project = {
        projectId: row.project_id,
        projectName: row.project_name,
        ...emptyStatusCounts(),
        total: 0,
        adopted: 0,
      };
      reporter.projects.set(row.project_id, project);
    }
    project[row.status] += row.c;
  }

  const reporters: ReporterStat[] = [...byReporter.values()]
    .map((row) => {
      const projects = [...row.projects.values()]
        .map((project) => ({
          ...project,
          total: countTotal(project),
          adopted: countAdopted(project),
        }))
        .sort(
          (a, b) =>
            b.total - a.total ||
            a.projectName.localeCompare(b.projectName, "zh")
        );
      return {
        reporterType: row.reporterType,
        reporterId: row.reporterId,
        name: row.name,
        presence: row.presence,
        ...row.counts,
        total: countTotal(row.counts),
        adopted: countAdopted(row.counts),
        projects,
      };
    })
    .sort(
      (a, b) =>
        b.total - a.total || a.name.localeCompare(b.name, "zh")
    );

  const trendRows = getDb()
    .prepare(
      `SELECT ${shanghaiDaySql("b.created_at")} AS day, COUNT(*) AS c
       FROM bugs b
       JOIN projects p ON p.id = b.project_id
       WHERE (? IS NULL OR b.created_at >= ?)
       GROUP BY day
       ORDER BY day`
    )
    .all(since, since) as { day: string | null; c: number }[];

  return {
    range,
    reporters,
    totals: {
      ...totals,
      total: countTotal(totals),
      adopted: countAdopted(totals),
      submitters: reporters.filter((row) => row.total > 0).length,
    },
    trend: buildAnalyticsTrend(
      range,
      trendRows.flatMap((row) => (row.day ? [{ day: row.day, count: row.c }] : []))
    ),
  };
}

export function listApiKeys(identity: Identity) {
  requireAnyPermission(identity, ["keys.user", "keys.admin"]);
  return getDb()
    .prepare(
      `SELECT id, name, key_prefix, role, created_by_user_id, last_used_at, use_count, disabled_at, revoked_at, created_at
       FROM api_keys ORDER BY id DESC`
    )
    .all() as Omit<ApiKeyRow, "key_hash">[];
}

function assertSuperAdminUser(identity: Identity, message: string) {
  if (identity.kind !== "user") throw new Error(message);
  const user = getUserById(identity.userId);
  if (!user || !hasPermission({ ...identity, role: user.role }, "keys.admin")) {
    throw new Error(message);
  }
}

function getApiKeyOrThrow(keyId: number) {
  const row = getDb()
    .prepare(
      `SELECT id, name, key_prefix, role, created_by_user_id, last_used_at, use_count, disabled_at, revoked_at, created_at
       FROM api_keys WHERE id = ?`
    )
    .get(keyId) as Omit<ApiKeyRow, "key_hash"> | undefined;
  if (!row) throw new Error("API Key 不存在");
  return row;
}

function replaceApiKeyProjects(keyId: number, role: Role, projectIds?: number[]) {
  getDb()
    .prepare("DELETE FROM api_key_projects WHERE api_key_id = ?")
    .run(keyId);
  if (role === "user") {
    if (!projectIds || projectIds.length === 0) {
      throw new Error("用户级 Key 必须绑定至少一个项目");
    }
  }
  // Admin keys: empty bindings mean all projects; non-empty limits scope.
  if (!projectIds || projectIds.length === 0) return;
  const stmt = getDb().prepare(
    "INSERT INTO api_key_projects (api_key_id, project_id) VALUES (?, ?)"
  );
  for (const pid of projectIds) stmt.run(keyId, pid);
}

export function createApiKey(
  identity: Identity,
  data: { name: string; role: Role; projectIds?: number[] }
) {
  if (identity.kind !== "user") {
    throw new Error("仅人类管理员可创建 API Key");
  }
  if (!data.name.trim()) throw new Error("名称必填");
  if (data.role !== "user" && data.role !== "admin") {
    throw new Error("API Key 角色无效");
  }
  if (data.role === "admin") assertSuperAdminUser(identity, "只有超级管理员可以创建管理员级 Key");
  else requireAnyPermission(identity, ["keys.user", "keys.admin"]);
  if (data.role === "user" && (!data.projectIds || data.projectIds.length === 0)) {
    throw new Error("用户级 Key 必须绑定至少一个项目");
  }
  const generated = generateApiKey();
  const t = nowIso();
  const tx = getDb().transaction(() => {
    const info = getDb()
      .prepare(
        `INSERT INTO api_keys (name, key_hash, key_prefix, role, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.name.trim(),
        generated.hash,
        generated.prefix,
        data.role,
        identity.userId,
        t
      );
    const id = Number(info.lastInsertRowid);
    replaceApiKeyProjects(id, data.role, data.projectIds);
    return id;
  });
  const id = tx();
  return { id, rawKey: generated.raw, prefix: generated.prefix };
}

export type ApiKeyUpdatePatch = {
  name?: string;
  role?: Role;
  projectIds?: number[];
  disabled?: boolean;
  regenerate?: boolean;
};

export function updateApiKey(
  identity: Identity,
  keyId: number,
  patch: ApiKeyUpdatePatch
) {
  if (identity.kind !== "user") {
    throw new Error("仅人类管理员可管理 API Key");
  }
  const existingRole = getApiKeyOrThrow(keyId).role;
  if (existingRole === "admin" || patch.role === "admin") {
    assertSuperAdminUser(identity, "只有超级管理员可以管理管理员级 Key");
  } else {
    requireAnyPermission(identity, ["keys.user", "keys.admin"]);
  }
  if (patch.role !== undefined && patch.role !== "user" && patch.role !== "admin") {
    throw new Error("API Key 角色无效");
  }
  const existing = getApiKeyOrThrow(keyId);
  const hasMeta =
    patch.name !== undefined ||
    patch.role !== undefined ||
    patch.projectIds !== undefined;
  const hasLifecycle =
    patch.disabled !== undefined || patch.regenerate === true;
  if (!hasMeta && !hasLifecycle) {
    throw new Error("无有效字段");
  }

  // Legacy rows may still have revoked_at; treat as immutable aside from delete.
  if (existing.revoked_at) {
    throw new Error("已吊销的 Key 不可修改");
  }

  if (patch.regenerate) {
    if (existing.disabled_at) {
      throw new Error("已禁用的 Key 不可重新生成");
    }
  }

  let rawKey: string | undefined;
  let prefix: string | undefined;

  const tx = getDb().transaction(() => {
    if (patch.disabled !== undefined) {
      getDb()
        .prepare("UPDATE api_keys SET disabled_at = ? WHERE id = ?")
        .run(patch.disabled ? nowIso() : null, keyId);
    }

    const nextRole = patch.role ?? existing.role;
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new Error("名称必填");
      getDb().prepare("UPDATE api_keys SET name = ? WHERE id = ?").run(name, keyId);
    }
    if (patch.role !== undefined) {
      getDb()
        .prepare("UPDATE api_keys SET role = ? WHERE id = ?")
        .run(patch.role, keyId);
    }
    if (patch.role !== undefined || patch.projectIds !== undefined) {
      const projectIds =
        patch.projectIds !== undefined
          ? patch.projectIds
          : (
              getDb()
                .prepare(
                  "SELECT project_id FROM api_key_projects WHERE api_key_id = ?"
                )
                .all(keyId) as { project_id: number }[]
            ).map((r) => r.project_id);
      replaceApiKeyProjects(keyId, nextRole, projectIds);
    }

    if (patch.regenerate) {
      const generated = generateApiKey();
      getDb()
        .prepare(
          "UPDATE api_keys SET key_hash = ?, key_prefix = ? WHERE id = ?"
        )
        .run(generated.hash, generated.prefix, keyId);
      rawKey = generated.raw;
      prefix = generated.prefix;
    }
  });
  tx();

  if (rawKey && prefix) return { ok: true as const, rawKey, prefix };
  return { ok: true as const };
}

export function deleteApiKey(identity: Identity, keyId: number) {
  if (identity.kind !== "user") throw new Error("仅人类管理员可管理 API Key");
  const row = getApiKeyOrThrow(keyId);
  if (row.role === "admin") {
    assertSuperAdminUser(identity, "只有超级管理员可以管理管理员级 Key");
  } else {
    requireAnyPermission(identity, ["keys.user", "keys.admin"]);
  }
  getDb().prepare("DELETE FROM api_keys WHERE id = ?").run(keyId);
}

export function getBugHandlerLabel(bug: Pick<BugRow, "id" | "status">) {
  if (bug.status === "pending") return null;
  const event = getDb()
    .prepare(
      `SELECT actor_type, actor_id FROM bug_status_events
       WHERE bug_id = ? AND to_status IN (${HANDLER_EVENT_STATUSES_SQL})
         AND IFNULL(kind, 'transition') = 'transition'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(bug.id) as { actor_type: "user" | "api_key"; actor_id: number } | undefined;
  if (!event) return null;
  return resolveActorLabel(event.actor_type, event.actor_id);
}

export function resolveActorLabel(
  actorType: "user" | "api_key",
  actorId: number
) {
  if (actorType === "user") {
    const u = getDb()
      .prepare("SELECT username FROM users WHERE id = ?")
      .get(actorId) as { username: string } | undefined;
    return u?.username || `已删除用户 #${actorId}`;
  }
  const k = getDb()
    .prepare("SELECT name FROM api_keys WHERE id = ?")
    .get(actorId) as { name: string } | undefined;
  return k ? `Key:${k.name}` : `已删除 Key #${actorId}`;
}

/** Reporter email for agents. Empty when the reporter is an API Key, deleted, or has no email. */
export function resolveReporterEmail(
  reporterType: "user" | "api_key",
  reporterId: number
) {
  if (reporterType !== "user") return "";
  const u = getDb()
    .prepare("SELECT email FROM users WHERE id = ?")
    .get(reporterId) as { email: string | null } | undefined;
  return (u?.email ?? "").trim();
}

export type ProjectAttentionCounts = {
  pending: number;
  awaitingConfirm: number;
  needsInfo: number;
  readyToRelease: number;
  open: number;
};

function emptyAttentionCounts(): ProjectAttentionCounts {
  return { pending: 0, awaitingConfirm: 0, needsInfo: 0, readyToRelease: 0, open: 0 };
}

export function openBugCountsByProject(identity: Identity) {
  const projects = listProjects(identity);
  const result: Record<number, ProjectAttentionCounts> = {};
  for (const project of projects) result[project.id] = emptyAttentionCounts();
  if (projects.length === 0) return result;

  const ids = projects.map((project) => project.id);
  const placeholders = ids.map(() => "?").join(",");
  const admins = hasPermission(identity, "projects.all")
    ? new Set(ids)
    : projectAdminIds(identity, ids);
  const rows = getDb()
    .prepare(
      `SELECT project_id, status, COUNT(*) AS c
       FROM bugs
       WHERE project_id IN (${placeholders})
         AND status IN ('pending', 'fixing', 'needs_info', 'needs_product', 'ready_to_release', 'awaiting_confirm')
       GROUP BY project_id, status`
    )
    .all(...ids) as { project_id: number; status: BugStatus; c: number }[];

  for (const row of rows) {
    const counts = result[row.project_id];
    if (!counts) continue;
    counts.open += row.c;
    if (row.status === "pending") counts.pending = row.c;
    if (admins.has(row.project_id) && row.status === "awaiting_confirm") {
      counts.awaitingConfirm = row.c;
    }
    if (admins.has(row.project_id) && row.status === "needs_info") {
      counts.needsInfo = row.c;
    }
    if (admins.has(row.project_id) && row.status === "ready_to_release") {
      counts.readyToRelease = row.c;
    }
  }

  const userProjectIds = ids.filter((id) => !admins.has(id));
  if (userProjectIds.length > 0) {
    const reporterType = identity.kind === "user" ? "user" : "api_key";
    const reporterId = identity.kind === "user" ? identity.userId : identity.apiKeyId;
    const userPlaceholders = userProjectIds.map(() => "?").join(",");
    const own = getDb()
      .prepare(
        `SELECT project_id, status, COUNT(*) AS c
         FROM bugs
         WHERE project_id IN (${userPlaceholders})
           AND status IN ('awaiting_confirm', 'needs_info')
           AND reporter_type = ?
           AND reporter_id = ?
         GROUP BY project_id, status`
      )
      .all(...userProjectIds, reporterType, reporterId) as {
      project_id: number;
      status: BugStatus;
      c: number;
    }[];
    for (const row of own) {
      const counts = result[row.project_id];
      if (!counts) continue;
      if (row.status === "awaiting_confirm") counts.awaitingConfirm = row.c;
      if (row.status === "needs_info") counts.needsInfo = row.c;
    }

    const standInRows = getDb()
      .prepare(
        `SELECT id, project_id, reporter_type, reporter_id, status
         FROM bugs
         WHERE project_id IN (${userPlaceholders})
           AND status IN ('awaiting_confirm', 'needs_info')`
      )
      .all(...userProjectIds) as {
      id: number;
      project_id: number;
      reporter_type: ActorType;
      reporter_id: number;
      status: BugStatus;
    }[];
    for (const row of standInRows) {
      if (row.reporter_type === reporterType && row.reporter_id === reporterId) continue;
      if (!actsAsReporter(identity, row.project_id, row.reporter_type, row.reporter_id)) continue;
      const counts = result[row.project_id];
      if (!counts) continue;
      if (row.status === "awaiting_confirm") counts.awaitingConfirm += 1;
      if (row.status === "needs_info") counts.needsInfo += 1;
    }
  }

  return result;
}

/** Total bug count per accessible project (all statuses). */
export function bugTotalsByProject(identity: Identity) {
  const projects = listProjects(identity);
  const result: Record<number, number> = {};
  for (const project of projects) result[project.id] = 0;
  if (projects.length === 0) return result;

  const ids = projects.map((project) => project.id);
  const placeholders = ids.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT project_id, COUNT(*) AS c
       FROM bugs
       WHERE project_id IN (${placeholders})
       GROUP BY project_id`
    )
    .all(...ids) as { project_id: number; c: number }[];
  for (const row of rows) result[row.project_id] = row.c;
  return result;
}

const INBOX_KIND_ORDER = [
  "awaiting_confirm",
  "ready_to_release",
  "needs_product",
  "invalid",
  "needs_info",
  "fixing",
  "pending",
] as const;

export type InboxKind = (typeof INBOX_KIND_ORDER)[number];

const INBOX_HINT: Record<InboxKind, string> = {
  awaiting_confirm: "确认修复是否有效",
  ready_to_release: "纳入本次发布",
  needs_product: "判断做不做",
  invalid: "认可，或提出异议",
  needs_info: "补充材料",
  fixing: "提交修复说明",
  pending: "接单或给出结论",
};

const INBOX_KIND_LABEL: Record<InboxKind, string> = {
  awaiting_confirm: "待确认",
  ready_to_release: "待发布",
  needs_product: "待产品经理确认",
  invalid: "不属实",
  needs_info: "待补充",
  fixing: "修复中",
  pending: "待处理",
};

const INBOX_PRIORITY_RANK: Record<Priority, number> = { p1: 0, p2: 1, p3: 2 };

export type InboxItem = {
  id: number;
  publicId: string;
  title: string;
  priority: Priority;
  status: InboxKind;
  hint: string;
  updatedAt?: string;
  /** 待确认时的重测说明，一行。 */
  detail?: string;
  /** 未提交的新建报障。点进去打开工作页上的这份草稿，不是报障详情。 */
  draftId?: number;
};

export type InboxCountKind = InboxKind | "draft";

export type InboxGroup = {
  projectId: number;
  projectName: string;
  counts: { kind: InboxCountKind; label: string; count: number }[];
  items: InboxItem[];
  pendingOverflow: number;
};

export type Inbox = {
  total: number;
  groups: InboxGroup[];
};

type InboxRow = {
  id: number;
  project_id: number;
  public_id: string;
  title: string;
  priority: Priority;
  status: InboxKind;
  updated_at: string;
};

function isInboxKind(status: string): status is InboxKind {
  return (INBOX_KIND_ORDER as readonly string[]).includes(status);
}

const INBOX_SELECT = `id, project_id, public_id, title, priority, status, updated_at`;

function loadStandInInboxRows(identity: Identity, projectIds: number[]): InboxRow[] {
  if (projectIds.length === 0) return [];
  const placeholders = projectIds.map(() => "?").join(",");
  const candidates = getDb()
    .prepare(
      `SELECT ${INBOX_SELECT}, reporter_type, reporter_id
       FROM bugs
       WHERE project_id IN (${placeholders})
         AND status IN ('awaiting_confirm', 'invalid', 'needs_info')`
    )
    .all(...projectIds) as (InboxRow & {
    reporter_type: ActorType;
    reporter_id: number;
  })[];
  return candidates.filter((row) =>
    actsAsReporter(identity, row.project_id, row.reporter_type, row.reporter_id)
  );
}

function loadInboxRows(identity: Identity, projects: ProjectRow[]): InboxRow[] {
  if (projects.length === 0) return [];
  const ids = projects.map((project) => project.id);
  const behaviors = readBehaviors(ids);
  const placeholders = ids.map(() => "?").join(",");
  const actorType = identity.kind === "user" ? "user" : "api_key";
  const actorId = identity.kind === "user" ? identity.userId : identity.apiKeyId;
  const personal = getDb()
    .prepare(
      `SELECT ${INBOX_SELECT}
       FROM bugs
       WHERE project_id IN (${placeholders})
         AND reporter_type = ?
         AND reporter_id = ?
         AND status IN ('awaiting_confirm', 'invalid', 'needs_info')`
    )
    .all(...ids, actorType, actorId) as InboxRow[];

  const rows = personal.filter((row) => isInboxKind(row.status));
  const seen = new Set(rows.map((row) => row.id));
  const standIn = loadStandInInboxRows(identity, ids);
  for (const row of standIn) {
    if (!isInboxKind(row.status) || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  const adminIds = [...projectAdminIds(identity, ids)];
  if (adminIds.length > 0) {
    const adminPlaceholders = adminIds.map(() => "?").join(",");
    const pending = getDb()
      .prepare(
        `SELECT ${INBOX_SELECT}
         FROM bugs
         WHERE project_id IN (${adminPlaceholders}) AND status = 'pending'`
      )
      .all(...adminIds) as InboxRow[];
    const product = getDb()
      .prepare(
        `SELECT ${INBOX_SELECT}
         FROM bugs
         WHERE project_id IN (${adminPlaceholders}) AND status = 'needs_product'`
      )
      .all(...adminIds) as InboxRow[];
    const releasing = getDb()
      .prepare(
        `SELECT ${INBOX_SELECT}
         FROM bugs
         WHERE project_id IN (${adminPlaceholders}) AND status = 'ready_to_release'`
      )
      .all(...adminIds) as InboxRow[];
    const fixing = getDb()
      .prepare(
        `SELECT b.id, b.project_id, b.public_id, b.title, b.priority, b.status, b.updated_at
         FROM bugs b
         JOIN bug_status_events e ON e.bug_id = b.id AND e.to_status = 'fixing'
         WHERE b.project_id IN (${adminPlaceholders})
           AND b.status = 'fixing'
           AND e.actor_type = ?
           AND e.actor_id = ?
           AND e.id = (
             SELECT MAX(e2.id) FROM bug_status_events e2
             WHERE e2.bug_id = b.id AND e2.to_status = 'fixing'
           )`
      )
      .all(...adminIds, actorType, actorId) as InboxRow[];
    for (const row of [...product, ...releasing, ...fixing, ...pending]) {
      if (!isInboxKind(row.status) || seen.has(row.id)) continue;
      const behavior = behaviors.get(row.project_id);
      if (!behavior || !adminInboxShows(behavior, row.status)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }

  if (identity.kind === "user") {
    const namedIds = projects
      .filter((project) => matchesProductManager(identity.username, project.product_manager))
      .map((project) => project.id);
    if (namedIds.length > 0) {
      const namedPlaceholders = namedIds.map(() => "?").join(",");
      const named = getDb()
        .prepare(
          `SELECT ${INBOX_SELECT}
           FROM bugs
           WHERE project_id IN (${namedPlaceholders}) AND status = 'needs_product'`
        )
        .all(...namedIds) as InboxRow[];
      for (const row of named) {
        if (!isInboxKind(row.status) || seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
      }
    }
  }

  return rows;
}

function buildInbox(identity: Identity, excludeStatuses: readonly InboxKind[] = []): Inbox {
  const projects = listProjects(identity);
  if (projects.length === 0) return { total: 0, groups: [] };

  const excluded = new Set(excludeStatuses);
  const ids = projects.map((project) => project.id);
  const behaviors = readBehaviors(ids);
  const adminIds = new Set(projectAdminIds(identity, ids));
  const rows = loadInboxRows(identity, projects).filter((row) => !excluded.has(row.status));

  const byProject = new Map<number, InboxRow[]>();
  for (const row of rows) {
    const list = byProject.get(row.project_id) ?? [];
    list.push(row);
    byProject.set(row.project_id, list);
  }
  const draftsByProject = new Map<number, ReturnType<typeof listOpenAskDrafts>>();
  for (const draft of listOpenAskDrafts(identity)) {
    const list = draftsByProject.get(draft.projectId) ?? [];
    list.push(draft);
    draftsByProject.set(draft.projectId, list);
  }

  let total = 0;
  const groups: InboxGroup[] = [];
  for (const project of projects) {
    const list = byProject.get(project.id) ?? [];
    const drafts = draftsByProject.get(project.id) ?? [];
    if (!list.length && !drafts.length) continue;
    list.sort((a, b) => {
      const kind = INBOX_KIND_ORDER.indexOf(a.status) - INBOX_KIND_ORDER.indexOf(b.status);
      if (kind !== 0) return kind;
      const priority = INBOX_PRIORITY_RANK[a.priority] - INBOX_PRIORITY_RANK[b.priority];
      if (priority !== 0) return priority;
      if (a.updated_at !== b.updated_at) return a.updated_at < b.updated_at ? 1 : -1;
      return b.id - a.id;
    });
    const counts: InboxGroup["counts"] = INBOX_KIND_ORDER.flatMap((kind) => {
      if (excluded.has(kind)) return [];
      const count = list.filter((row) => row.status === kind).length;
      return count > 0 ? [{ kind, label: INBOX_KIND_LABEL[kind], count }] : [];
    });
    if (drafts.length) counts.unshift({ kind: "draft", label: "草稿", count: drafts.length });
    const pending = list.filter((row) => row.status === "pending");
    const cap = behaviors.get(project.id)?.inboxPendingCap ?? 8;
    const shown = [
      ...list.filter((row) => row.status !== "pending"),
      ...pending.slice(0, cap),
    ];
    total += list.length + drafts.length;
    groups.push({
      projectId: project.id,
      projectName: project.name,
      counts,
      pendingOverflow: pending.length - Math.min(pending.length, cap),
      items: [
        ...drafts.map((draft) => ({
          id: -draft.id,
          publicId: "草稿",
          title: draft.inboxTitle,
          priority: draft.priority,
          status: "pending" as const,
          hint: draft.hint,
          updatedAt: draft.updatedAt,
          draftId: draft.id,
        })),
        ...shown.map((row) => ({
          id: row.id,
          publicId: row.public_id,
          title: row.title,
          priority: row.priority,
          status: row.status,
          updatedAt: row.updated_at,
          hint:
            row.status === "needs_product" && !adminIds.has(row.project_id)
              ? "等你看过"
              : INBOX_HINT[row.status],
        })),
      ],
    });
  }

  return { total, groups };
}

export function listInbox(identity: Identity): Inbox {
  return buildInbox(identity);
}

const CLOSE_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const STOCK_RETEST = new Set(["已随发布进入待确认", "确认已修复"]);

export function listCloseInbox(identity: Identity): { fresh: Inbox; stale: Inbox } {
  const projects = listProjects(identity);
  const empty = { total: 0, groups: [] as InboxGroup[] };
  if (projects.length === 0) return { fresh: empty, stale: empty };
  const ids = projects.map((project) => project.id);
  const placeholders = ids.map(() => "?").join(",");
  const actorType = identity.kind === "user" ? "user" : "api_key";
  const actorId = identity.kind === "user" ? identity.userId : identity.apiKeyId;
  const own = getDb()
    .prepare(
      `SELECT ${INBOX_SELECT}
       FROM bugs
       WHERE project_id IN (${placeholders})
         AND reporter_type = ?
         AND reporter_id = ?
         AND status IN ('awaiting_confirm', 'invalid', 'needs_info')`
    )
    .all(...ids, actorType, actorId) as InboxRow[];
  const seen = new Set(own.map((row) => row.id));
  const rows = [...own];
  for (const row of loadStandInInboxRows(identity, ids)) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  const notes = closeInboxNotes(rows);
  const now = Date.now();
  const fresh: InboxRow[] = [];
  const stale: InboxRow[] = [];
  for (const row of rows) {
    const at = Date.parse(row.updated_at);
    if (row.status === "invalid" && Number.isFinite(at) && now - at >= CLOSE_STALE_MS) stale.push(row);
    else fresh.push(row);
  }
  return {
    fresh: inboxFromPersonal(projects, fresh, notes),
    stale: inboxFromPersonal(projects, stale, notes),
  };
}

export function withoutInboxItems(inbox: Inbox, ids: Set<number>): Inbox {
  let total = 0;
  const groups: InboxGroup[] = [];
  for (const group of inbox.groups) {
    const items = group.items.filter((item) => !item.draftId && !ids.has(item.id));
    const drafts = group.items.filter((item) => item.draftId && !ids.has(item.id));
    const kept = [...drafts, ...items];
    if (kept.length === 0 && group.pendingOverflow === 0) continue;
    const counts: InboxGroup["counts"] = INBOX_KIND_ORDER.flatMap((kind) => {
      const count = items.filter((item) => item.status === kind).length;
      return count > 0 ? [{ kind, label: INBOX_KIND_LABEL[kind], count }] : [];
    });
    if (drafts.length) counts.unshift({ kind: "draft", label: "草稿", count: drafts.length });
    total += kept.length + group.pendingOverflow;
    groups.push({ ...group, items: kept, counts });
  }
  return { total, groups };
}

function inboxFromPersonal(
  projects: ProjectRow[],
  rows: InboxRow[],
  notes: Map<number, string>
): Inbox {
  const byProject = new Map<number, InboxRow[]>();
  for (const row of rows) {
    const list = byProject.get(row.project_id) ?? [];
    list.push(row);
    byProject.set(row.project_id, list);
  }
  let total = 0;
  const groups: InboxGroup[] = [];
  for (const project of projects) {
    const list = byProject.get(project.id);
    if (!list?.length) continue;
    list.sort((a, b) => {
      const kind = INBOX_KIND_ORDER.indexOf(a.status) - INBOX_KIND_ORDER.indexOf(b.status);
      if (kind !== 0) return kind;
      if (a.updated_at !== b.updated_at) return a.updated_at < b.updated_at ? 1 : -1;
      return b.id - a.id;
    });
    const counts = INBOX_KIND_ORDER.flatMap((kind) => {
      const count = list.filter((row) => row.status === kind).length;
      return count > 0 ? [{ kind, label: INBOX_KIND_LABEL[kind], count }] : [];
    });
    total += list.length;
    groups.push({
      projectId: project.id,
      projectName: project.name,
      counts,
      pendingOverflow: 0,
      items: list.map((row) => ({
        id: row.id,
        publicId: row.public_id,
        title: row.title,
        priority: row.priority,
        status: row.status,
        hint: INBOX_HINT[row.status],
        updatedAt: row.updated_at,
        detail: notes.get(row.id) || undefined,
      })),
    });
  }
  return { total, groups };
}

function retestExcerpts(bugIds: number[]) {
  const notes = new Map<number, string>();
  if (bugIds.length === 0) return notes;
  const marks = bugIds.map(() => "?").join(",");
  const events = getDb()
    .prepare(
      `SELECT bug_id, to_status, note
       FROM bug_status_events
       WHERE bug_id IN (${marks})
         AND to_status IN ('awaiting_confirm', 'ready_to_release')
         AND note IS NOT NULL AND trim(note) != ''
       ORDER BY id DESC`
    )
    .all(...bugIds) as { bug_id: number; to_status: string; note: string }[];
  const byBug = new Map<number, { to_status: string; note: string }[]>();
  for (const event of events) {
    const list = byBug.get(event.bug_id) ?? [];
    list.push(event);
    byBug.set(event.bug_id, list);
  }
  for (const [bugId, list] of byBug) {
    const awaiting = list.find(
      (event) => event.to_status === "awaiting_confirm" && !STOCK_RETEST.has(event.note.trim())
    );
    const submitted = list.find((event) => event.to_status === "ready_to_release");
    const text = awaiting
      ? markdownSection(awaiting.note, "请这样重测") || awaiting.note
      : submitted
        ? markdownSection(submitted.note, "请这样重测")
        : "";
    const line = text.replace(/\s+/g, " ").trim().slice(0, 160);
    if (line) notes.set(bugId, line);
  }
  return notes;
}

function closeInboxNotes(rows: InboxRow[]) {
  const notes = retestExcerpts(rows.filter((row) => row.status === "awaiting_confirm").map((row) => row.id));
  const extraIds = rows
    .filter((row) => row.status === "invalid" || row.status === "needs_info")
    .map((row) => row.id);
  if (extraIds.length === 0) return notes;
  const marks = extraIds.map(() => "?").join(",");
  const events = getDb()
    .prepare(
      `SELECT bug_id, to_status, note
       FROM bug_status_events
       WHERE bug_id IN (${marks})
         AND to_status IN ('invalid', 'needs_info')
         AND note IS NOT NULL AND trim(note) != ''
       ORDER BY id DESC`
    )
    .all(...extraIds) as { bug_id: number; to_status: string; note: string }[];
  const seen = new Set<number>();
  for (const event of events) {
    if (seen.has(event.bug_id) || notes.has(event.bug_id)) continue;
    const line = event.note.replace(/\s+/g, " ").trim().slice(0, 160);
    if (!line) continue;
    seen.add(event.bug_id);
    notes.set(event.bug_id, line);
  }
  return notes;
}

export function closeoutNotesForBugs(bugIds: number[]) {
  return retestExcerpts(bugIds);
}

/** Top-bar bell: same as 待我处理, but never includes 待发布 (release agent handles those). */
export function listActionInbox(identity: Identity): Inbox {
  return buildInbox(identity, ["ready_to_release"]);
}

const MY_OPEN_ORDER = ["pending", "fixing", "needs_product", "ready_to_release"] as const;

const MY_OPEN_HINT: Record<(typeof MY_OPEN_ORDER)[number], string> = {
  pending: "还没人接单",
  fixing: "正在修",
  needs_product: "等产品决定",
  ready_to_release: "还没发布",
};

export function listMyOpenBugs(identity: Identity): Inbox {
  const projects = listProjects(identity);
  if (projects.length === 0) return { total: 0, groups: [] };
  const ids = projects.map((project) => project.id);
  const placeholders = ids.map(() => "?").join(",");
  const actorType = identity.kind === "user" ? "user" : "api_key";
  const actorId = identity.kind === "user" ? identity.userId : identity.apiKeyId;
  const waiting = new Set(loadInboxRows(identity, projects).map((row) => row.id));
  const open = (
    getDb()
      .prepare(
        `SELECT ${INBOX_SELECT}
         FROM bugs
         WHERE project_id IN (${placeholders})
           AND reporter_type = ?
           AND reporter_id = ?
           AND status IN ('pending', 'fixing', 'needs_product', 'ready_to_release')`
      )
      .all(...ids, actorType, actorId) as InboxRow[]
  ).filter((row) => isInboxKind(row.status) && !waiting.has(row.id));

  const byProject = new Map<number, InboxRow[]>();
  for (const row of open) {
    const list = byProject.get(row.project_id) ?? [];
    list.push(row);
    byProject.set(row.project_id, list);
  }

  let total = 0;
  const groups: InboxGroup[] = [];
  for (const project of projects) {
    const list = byProject.get(project.id);
    if (!list?.length) continue;
    list.sort((a, b) => {
      const kind = MY_OPEN_ORDER.indexOf(a.status as (typeof MY_OPEN_ORDER)[number]) -
        MY_OPEN_ORDER.indexOf(b.status as (typeof MY_OPEN_ORDER)[number]);
      if (kind !== 0) return kind;
      const priority = INBOX_PRIORITY_RANK[a.priority] - INBOX_PRIORITY_RANK[b.priority];
      if (priority !== 0) return priority;
      if (a.updated_at !== b.updated_at) return a.updated_at < b.updated_at ? 1 : -1;
      return b.id - a.id;
    });
    const counts = MY_OPEN_ORDER.flatMap((kind) => {
      const count = list.filter((row) => row.status === kind).length;
      return count > 0 ? [{ kind, label: INBOX_KIND_LABEL[kind], count }] : [];
    });
    total += list.length;
    groups.push({
      projectId: project.id,
      projectName: project.name,
      counts,
      pendingOverflow: 0,
      items: list.map((row) => ({
        id: row.id,
        publicId: row.public_id,
        title: row.title,
        priority: row.priority,
        status: row.status,
        hint: MY_OPEN_HINT[row.status as (typeof MY_OPEN_ORDER)[number]],
      })),
    });
  }
  return { total, groups };
}

export type SeeAlsoItem = {
  id: number;
  publicId: string;
  title: string;
  status: BugStatus;
};

export function listSeeAlso(identity: Identity, bugId: number): SeeAlsoItem[] {
  getBug(identity, bugId);
  return getDb()
    .prepare(
      `SELECT DISTINCT b.id, b.public_id AS publicId, b.title, b.status
       FROM bug_see_also link
       JOIN bugs b ON b.id = CASE WHEN link.bug_id = ? THEN link.see_bug_id ELSE link.bug_id END
       WHERE link.bug_id = ? OR link.see_bug_id = ?
       ORDER BY b.public_id`
    )
    .all(bugId, bugId, bugId) as SeeAlsoItem[];
}

export function setSeeAlso(identity: Identity, bugId: number, publicId: string) {
  const source = getBug(identity, bugId);
  const target = getDb()
    .prepare("SELECT * FROM bugs WHERE public_id = ?")
    .get(publicId.trim()) as BugRow | undefined;
  if (!target) throw new Error("报障不存在");
  if (target.id === source.id) throw new Error("不能先看自己");
  if (target.project_id !== source.project_id) throw new Error("只能先看这个项目里的报障");
  getBug(identity, target.id);
  getDb()
    .prepare(
      `INSERT INTO bug_see_also (bug_id, see_bug_id, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(bug_id) DO UPDATE SET see_bug_id = excluded.see_bug_id, created_at = excluded.created_at`
    )
    .run(source.id, target.id, nowIso());
}

export function clearSeeAlso(identity: Identity, bugId: number, otherBugId: number) {
  getBug(identity, bugId);
  getBug(identity, otherBugId);
  getDb()
    .prepare(
      `DELETE FROM bug_see_also
       WHERE (bug_id = ? AND see_bug_id = ?)
          OR (bug_id = ? AND see_bug_id = ?)`
    )
    .run(bugId, otherBugId, otherBugId, bugId);
}

export { hashApiKey, STATUS_LABEL, ACTION_LABEL };
