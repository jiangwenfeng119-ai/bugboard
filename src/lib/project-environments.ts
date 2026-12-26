import { getDb, nowIso } from "./db";
import { canAccessProject, requirePermission } from "./permissions";
import type { Identity } from "./types";

export type EnvironmentKind = "dev" | "test" | "prod" | "other";

export type ProjectEnvironment = {
  id: number;
  project_id: number;
  name: string;
  kind: EnvironmentKind;
  url: string;
  how_to_verify: string;
  notes: string;
  owner: string;
  position: number;
  is_default: number;
  created_at: string;
  updated_at: string;
};

export const ENVIRONMENT_KINDS: EnvironmentKind[] = ["dev", "test", "prod", "other"];

export const ENVIRONMENT_KIND_LABEL: Record<EnvironmentKind, string> = {
  dev: "开发环境",
  test: "测试环境",
  prod: "生产环境",
  other: "其他",
};

export const ENVIRONMENT_CARDS_MAX = 20;

export type EnvironmentInput = {
  name?: unknown;
  kind?: unknown;
  url?: unknown;
  how_to_verify?: unknown;
  notes?: unknown;
  owner?: unknown;
  is_default?: unknown;
};

export type EnvironmentPatch = Partial<EnvironmentInput> & {
  position?: unknown;
};

function isEnvironmentKind(value: unknown): value is EnvironmentKind {
  return value === "dev" || value === "test" || value === "prod" || value === "other";
}

function text(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : value === undefined || value === null
      ? ""
      : String(value).trim();
}

function defaultFlag(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function validateUrl(raw: string) {
  if (!raw) return "";
  if (raw.length > 500) throw new Error("环境地址不能超过 500 字");
  if (!/^https?:\/\//i.test(raw)) throw new Error("环境地址格式无效");
  return raw;
}

function validateFields(input: {
  name: string;
  kind: EnvironmentKind;
  url: string;
  how_to_verify: string;
  notes: string;
  owner: string;
}) {
  const name = input.name.trim();
  if (!name) throw new Error("环境名称必填");
  if (name.length > 40) throw new Error("环境名称不能超过 40 字");
  if (!isEnvironmentKind(input.kind)) throw new Error("环境分类无效");
  const url = validateUrl(input.url.trim());
  const howToVerify = input.how_to_verify.trim();
  if (howToVerify.length > 1000) throw new Error("怎么验不能超过 1000 字");
  const notes = input.notes.trim();
  if (notes.length > 1000) throw new Error("说明不能超过 1000 字");
  const owner = input.owner.trim();
  if (owner.length > 80) throw new Error("负责人不能超过 80 字");
  return { name, kind: input.kind, url, how_to_verify: howToVerify, notes, owner };
}

function assertProjectAccess(identity: Identity, projectId: number) {
  requirePermission(identity, "handbook.edit");
  const project = getDb().prepare("SELECT id FROM projects WHERE id = ?").get(projectId);
  if (!project) throw new Error("项目不存在");
  if (!canAccessProject(identity, projectId)) throw new Error("无权访问该项目");
}

export function listEnvironments(projectId: number): ProjectEnvironment[] {
  return getDb()
    .prepare(
      `SELECT * FROM project_environments
       WHERE project_id = ?
       ORDER BY position ASC, id ASC`
    )
    .all(projectId) as ProjectEnvironment[];
}

export function environmentsByProject(
  projectIds: number[]
): Record<number, ProjectEnvironment[]> {
  const result: Record<number, ProjectEnvironment[]> = {};
  for (const id of projectIds) result[id] = [];
  if (projectIds.length === 0) return result;
  const placeholders = projectIds.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT * FROM project_environments
       WHERE project_id IN (${placeholders})
       ORDER BY project_id ASC, position ASC, id ASC`
    )
    .all(...projectIds) as ProjectEnvironment[];
  for (const row of rows) {
    if (!result[row.project_id]) result[row.project_id] = [];
    result[row.project_id].push(row);
  }
  return result;
}

export function createEnvironment(
  identity: Identity,
  projectId: number,
  input: EnvironmentInput
): ProjectEnvironment {
  assertProjectAccess(identity, projectId);
  const fields = validateFields({
    name: text(input.name),
    kind: (input.kind === undefined ? "other" : input.kind) as EnvironmentKind,
    url: text(input.url),
    how_to_verify: text(input.how_to_verify),
    notes: text(input.notes),
    owner: text(input.owner),
  });
  const isDefault = defaultFlag(input.is_default);
  const t = nowIso();
  const id = getDb().transaction(() => {
    const count = (
      getDb()
        .prepare("SELECT COUNT(*) AS c FROM project_environments WHERE project_id = ?")
        .get(projectId) as { c: number }
    ).c;
    if (count >= ENVIRONMENT_CARDS_MAX) {
      throw new Error(`环境卡不能超过 ${ENVIRONMENT_CARDS_MAX} 张`);
    }
    if (isDefault) {
      getDb()
        .prepare("UPDATE project_environments SET is_default = 0 WHERE project_id = ?")
        .run(projectId);
    }
    const maxPos = (
      getDb()
        .prepare("SELECT MAX(position) AS m FROM project_environments WHERE project_id = ?")
        .get(projectId) as { m: number | null }
    )?.m;
    const position = maxPos === null || maxPos === undefined ? 0 : maxPos + 1;
    const info = getDb()
      .prepare(
        `INSERT INTO project_environments (
           project_id, name, kind, url, how_to_verify, notes, owner,
           position, is_default, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        fields.name,
        fields.kind,
        fields.url,
        fields.how_to_verify,
        fields.notes,
        fields.owner,
        position,
        isDefault ? 1 : 0,
        t,
        t
      );
    return Number(info.lastInsertRowid);
  })();
  return getDb()
    .prepare("SELECT * FROM project_environments WHERE id = ?")
    .get(id) as ProjectEnvironment;
}

export function updateEnvironment(
  identity: Identity,
  projectId: number,
  envId: number,
  patch: EnvironmentPatch
): ProjectEnvironment {
  assertProjectAccess(identity, projectId);
  const existing = getDb()
    .prepare("SELECT * FROM project_environments WHERE id = ? AND project_id = ?")
    .get(envId, projectId) as ProjectEnvironment | undefined;
  if (!existing) throw new Error("环境卡不存在");
  const fields = validateFields({
    name: patch.name === undefined ? existing.name : text(patch.name),
    kind: (patch.kind === undefined ? existing.kind : patch.kind) as EnvironmentKind,
    url: patch.url === undefined ? existing.url : text(patch.url),
    how_to_verify:
      patch.how_to_verify === undefined ? existing.how_to_verify : text(patch.how_to_verify),
    notes: patch.notes === undefined ? existing.notes : text(patch.notes),
    owner: patch.owner === undefined ? existing.owner : text(patch.owner),
  });
  const isDefault =
    patch.is_default === undefined ? existing.is_default === 1 : defaultFlag(patch.is_default);
  const position =
    patch.position !== undefined && Number.isFinite(Number(patch.position))
      ? Math.floor(Number(patch.position))
      : existing.position;
  const t = nowIso();
  getDb().transaction(() => {
    if (isDefault) {
      getDb()
        .prepare("UPDATE project_environments SET is_default = 0 WHERE project_id = ? AND id != ?")
        .run(projectId, envId);
    }
    getDb()
      .prepare(
        `UPDATE project_environments SET
           name = ?, kind = ?, url = ?, how_to_verify = ?, notes = ?, owner = ?,
           position = ?, is_default = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`
      )
      .run(
        fields.name,
        fields.kind,
        fields.url,
        fields.how_to_verify,
        fields.notes,
        fields.owner,
        position,
        isDefault ? 1 : 0,
        t,
        envId,
        projectId
      );
  })();
  return getDb()
    .prepare("SELECT * FROM project_environments WHERE id = ?")
    .get(envId) as ProjectEnvironment;
}

export function deleteEnvironment(
  identity: Identity,
  projectId: number,
  envId: number
): ProjectEnvironment[] {
  assertProjectAccess(identity, projectId);
  const existing = getDb()
    .prepare("SELECT id FROM project_environments WHERE id = ? AND project_id = ?")
    .get(envId, projectId);
  if (!existing) throw new Error("环境卡不存在");
  getDb()
    .prepare("DELETE FROM project_environments WHERE id = ? AND project_id = ?")
    .run(envId, projectId);
  return listEnvironments(projectId);
}

const LEGACY_KIND_MAP: { field: "dev_url" | "test_url" | "prod_url"; kind: "dev" | "test" | "prod"; name: string }[] = [
  { field: "dev_url", kind: "dev", name: "开发环境" },
  { field: "test_url", kind: "test", name: "测试环境" },
  { field: "prod_url", kind: "prod", name: "生产环境" },
];

/**
 * 兼容旧的项目环境字段：`dev_url` / `test_url` / `prod_url` 与 `verify_env`。
 * 在调用方的事务里执行，把变更同步到环境卡：
 * - 传了某地址：已有同 kind 卡则改地址，没有则新建；传空字符串删除对应卡。
 * - 传了 `verify_env`：清空旧默认；是 dev/test/prod 时把该 kind 卡设为默认。
 */
export function syncLegacyEnvironments(
  projectId: number,
  data: Partial<Record<"dev_url" | "test_url" | "prod_url" | "verify_env", string>>
) {
  const t = nowIso();
  for (const entry of LEGACY_KIND_MAP) {
    if (!Object.prototype.hasOwnProperty.call(data, entry.field)) continue;
    const raw = (data[entry.field] || "").trim();
    const existing = getDb()
      .prepare(
        "SELECT id FROM project_environments WHERE project_id = ? AND kind = ? ORDER BY position ASC, id ASC LIMIT 1"
      )
      .get(projectId, entry.kind) as { id: number } | undefined;
    if (raw) {
      const url = validateUrl(raw);
      if (existing) {
        getDb()
          .prepare("UPDATE project_environments SET url = ?, updated_at = ? WHERE id = ?")
          .run(url, t, existing.id);
      } else {
        const maxPos = (
          getDb()
            .prepare("SELECT MAX(position) AS m FROM project_environments WHERE project_id = ?")
            .get(projectId) as { m: number | null }
        )?.m;
        const position = maxPos === null || maxPos === undefined ? 0 : maxPos + 1;
        getDb()
          .prepare(
            `INSERT INTO project_environments (
               project_id, name, kind, url, how_to_verify, notes, owner,
               position, is_default, created_at, updated_at
             ) VALUES (?, ?, ?, ?, '', '', '', ?, 0, ?, ?)`
          )
          .run(projectId, entry.name, entry.kind, url, position, t, t);
      }
    } else if (existing) {
      getDb().prepare("DELETE FROM project_environments WHERE id = ?").run(existing.id);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(data, "verify_env")) return;
  const verify = (data.verify_env || "").trim();
  getDb()
    .prepare("UPDATE project_environments SET is_default = 0 WHERE project_id = ?")
    .run(projectId);
  if (verify === "dev" || verify === "test" || verify === "prod") {
    getDb()
      .prepare(
        `UPDATE project_environments SET is_default = 1, updated_at = ?
         WHERE id = (
           SELECT id FROM project_environments
           WHERE project_id = ? AND kind = ?
           ORDER BY position ASC, id ASC LIMIT 1
         )`
      )
      .run(t, projectId, verify);
  }
}

/**
 * 验收地址：默认环境卡 → kind=test → kind=dev → 旧项目字段（verify_env → test_url → dev_url）。
 */
export function acceptanceUrl(projectId: number): string {
  const card = getDb()
    .prepare(
      `SELECT url FROM project_environments
       WHERE project_id = ? AND url != ''
         AND (is_default = 1 OR kind IN ('test', 'dev'))
       ORDER BY
         CASE WHEN is_default = 1 THEN 0 WHEN kind = 'test' THEN 1 ELSE 2 END,
         position ASC, id ASC
       LIMIT 1`
    )
    .get(projectId) as { url: string } | undefined;
  if (card?.url.trim()) return card.url.trim();

  const legacy = getDb()
    .prepare("SELECT dev_url, test_url, prod_url, verify_env FROM projects WHERE id = ?")
    .get(projectId) as
    | { dev_url: string; test_url: string; prod_url: string; verify_env: string }
    | undefined;
  if (!legacy) return "";
  const verify = (legacy.verify_env || "").trim();
  if (verify === "dev" && legacy.dev_url.trim()) return legacy.dev_url.trim();
  if (verify === "test" && legacy.test_url.trim()) return legacy.test_url.trim();
  if (verify === "prod" && legacy.prod_url.trim()) return legacy.prod_url.trim();
  return legacy.test_url.trim() || legacy.dev_url.trim();
}
