import { nanoid } from "nanoid";
import { getDb, nowIso } from "./db";
import {
  PERMISSIONS,
  SYSTEM_GRANTS,
  SYSTEM_ROLE_NAMES,
  isPermissionId,
  isSystemRole,
  type PermissionId,
} from "./permission-catalog";
import {
  canAssignRole,
  canGrantPermission,
  permissionsFromJson,
  permissionsOf,
  requirePermission,
} from "./permissions";
import type { Identity, Role } from "./types";

export type AccountRoleView = {
  id: string;
  name: string;
  system: boolean;
  permissions: PermissionId[];
  userCount: number;
};

const RESERVED_NAMES = new Set(Object.values(SYSTEM_ROLE_NAMES));

function ordered(ids: Iterable<PermissionId>) {
  const have = new Set(ids);
  return PERMISSIONS.map((item) => item.id).filter((id) => have.has(id));
}

function cleanName(raw: string) {
  const name = raw.trim();
  if (!name) throw new Error("角色名称必填");
  if (name.length > 24) throw new Error("角色名称不能超过 24 个字");
  if (RESERVED_NAMES.has(name)) throw new Error("这个名称留给系统角色了");
  return name;
}

function assertUniqueName(name: string, exceptId?: string) {
  const row = getDb()
    .prepare("SELECT id FROM account_roles WHERE name = ? COLLATE NOCASE")
    .get(name) as { id: string } | undefined;
  if (row && row.id !== exceptId) throw new Error("已经有同名角色");
}

function normalizePermissions(raw: unknown) {
  if (!Array.isArray(raw)) throw new Error("权限无效");
  const next: PermissionId[] = [];
  for (const item of raw) {
    if (!isPermissionId(item)) throw new Error("权限无效");
    if (!next.includes(item)) next.push(item);
  }
  return ordered(next);
}

function userCounts() {
  const rows = getDb()
    .prepare("SELECT role, COUNT(*) AS c FROM users GROUP BY role")
    .all() as { role: string; c: number }[];
  return new Map(rows.map((row) => [row.role, row.c]));
}

export function roleDisplayName(role: string) {
  if (isSystemRole(role)) return SYSTEM_ROLE_NAMES[role];
  const row = getDb()
    .prepare("SELECT name FROM account_roles WHERE id = ?")
    .get(role) as { name: string } | undefined;
  return row?.name || "未知角色";
}

export function roleNameMap() {
  const map: Record<string, string> = { ...SYSTEM_ROLE_NAMES };
  const rows = getDb()
    .prepare("SELECT id, name FROM account_roles")
    .all() as { id: string; name: string }[];
  for (const row of rows) map[row.id] = row.name;
  return map;
}

export function listAccountRoles(): AccountRoleView[] {
  const counts = userCounts();
  const system = (Object.keys(SYSTEM_ROLE_NAMES) as Role[]).map((id) => ({
    id,
    name: SYSTEM_ROLE_NAMES[id],
    system: true,
    permissions: ordered(SYSTEM_GRANTS[id]),
    userCount: counts.get(id) ?? 0,
  }));
  const custom = getDb()
    .prepare(
      "SELECT id, name, permissions FROM account_roles ORDER BY created_at ASC, id ASC"
    )
    .all() as { id: string; name: string; permissions: string }[];
  return [
    ...system,
    ...custom.map((row) => ({
      id: row.id,
      name: row.name,
      system: false,
      permissions: ordered(permissionsFromJson(row.permissions) ?? []),
      userCount: counts.get(row.id) ?? 0,
    })),
  ];
}

export function assignableRoleChoices(identity: Identity) {
  return listAccountRoles()
    .filter((role) => canAssignRole(identity, role.id))
    .map((role) => ({ id: role.id, name: role.name }));
}

function requireEditable(identity: Identity, id: string) {
  requirePermission(identity, "users.manage");
  if (isSystemRole(id)) throw new Error("不能修改系统角色");
  const row = getDb()
    .prepare("SELECT id, name, permissions FROM account_roles WHERE id = ?")
    .get(id) as { id: string; name: string; permissions: string } | undefined;
  if (!row) throw new Error("角色不存在");
  const current = permissionsOf(id);
  if (!current) throw new Error("角色不存在");
  for (const permission of current) {
    if (!canGrantPermission(identity, permission)) {
      throw new Error("不能修改超出自己权限的角色");
    }
  }
  return { row, current };
}

export function createAccountRole(identity: Identity, name: string) {
  requirePermission(identity, "users.manage");
  const clean = cleanName(name);
  assertUniqueName(clean);
  const id = `r_${nanoid(10)}`;
  const t = nowIso();
  getDb()
    .prepare(
      `INSERT INTO account_roles (id, name, permissions, created_at, updated_at)
       VALUES (?, ?, '[]', ?, ?)`
    )
    .run(id, clean, t, t);
  return listAccountRoles().find((role) => role.id === id)!;
}

export function updateAccountRole(
  identity: Identity,
  id: string,
  patch: { name?: string; permissions?: unknown }
) {
  const { row } = requireEditable(identity, id);
  const name = patch.name === undefined ? row.name : cleanName(patch.name);
  if (name !== row.name) assertUniqueName(name, id);
  let permissions = ordered(permissionsOf(id) ?? []);
  if (patch.permissions !== undefined) {
    permissions = normalizePermissions(patch.permissions);
    for (const permission of permissions) {
      if (!canGrantPermission(identity, permission)) {
        throw new Error("不能分配超出自己权限的角色");
      }
    }
  }
  getDb()
    .prepare(
      "UPDATE account_roles SET name = ?, permissions = ?, updated_at = ? WHERE id = ?"
    )
    .run(name, JSON.stringify(permissions), nowIso(), id);
  return listAccountRoles().find((role) => role.id === id)!;
}

export function deleteAccountRole(identity: Identity, id: string) {
  requireEditable(identity, id);
  const used = getDb()
    .prepare("SELECT COUNT(*) AS c FROM users WHERE role = ?")
    .get(id) as { c: number };
  if (used.c > 0) throw new Error("还有账号在用这个角色，先把他们改成别的角色");
  getDb().prepare("DELETE FROM account_roles WHERE id = ?").run(id);
}
