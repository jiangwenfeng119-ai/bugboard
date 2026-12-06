import { getDb } from "./db";
import {
  GRANTABLE_WITHOUT_HOLDING,
  SYSTEM_GRANTS,
  isPermissionId,
  isSystemRole,
  type PermissionId,
} from "./permission-catalog";
import { isAdminRole } from "./roles";
import type { Identity } from "./types";

export function permissionsFromJson(raw: string): Set<PermissionId> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const set = new Set<PermissionId>();
  for (const item of parsed) {
    if (isPermissionId(item)) set.add(item);
  }
  return set;
}

export function permissionsOf(role: string): ReadonlySet<PermissionId> | null {
  if (isSystemRole(role)) return SYSTEM_GRANTS[role];
  const row = getDb()
    .prepare("SELECT permissions FROM account_roles WHERE id = ?")
    .get(role) as { permissions: string } | undefined;
  if (!row) return null;
  return permissionsFromJson(row.permissions);
}

export function hasPermission(identity: Identity, permission: PermissionId) {
  return !!permissionsOf(identity.role)?.has(permission);
}

export function requirePermission(identity: Identity, permission: PermissionId) {
  if (!hasPermission(identity, permission)) throw new Error("需要管理员权限");
  return true;
}

export function requireAnyPermission(identity: Identity, permissions: PermissionId[]) {
  if (!permissions.some((permission) => hasPermission(identity, permission))) {
    throw new Error("需要管理员权限");
  }
  return true;
}

const ADMIN_ENTRY: PermissionId[] = [
  "admin.enter",
  "users.manage",
  "users.appoint_superadmin",
  "keys.user",
  "keys.admin",
  "dispatch.configure",
  "behavior.configure",
];

export function canEnterAdmin(identity: Identity) {
  return ADMIN_ENTRY.some((permission) => hasPermission(identity, permission));
}

export function canGrantPermission(identity: Identity, permission: PermissionId) {
  if (hasPermission(identity, permission)) return true;
  if (!GRANTABLE_WITHOUT_HOLDING.has(permission)) return false;
  return (
    hasPermission(identity, "users.manage") ||
    hasPermission(identity, "users.appoint_superadmin")
  );
}

export function canAssignRole(identity: Identity, role: string) {
  const perms = permissionsOf(role);
  if (!perms) return false;
  const canStaff =
    hasPermission(identity, "users.manage") ||
    hasPermission(identity, "users.appoint_superadmin");
  if (role === "user" || role === "admin") return canStaff;
  if (role === "superadmin") return hasPermission(identity, "users.appoint_superadmin");
  if (!canStaff) return false;
  for (const permission of perms) {
    if (!canGrantPermission(identity, permission)) return false;
  }
  return true;
}

export function projectAdminIds(identity: Identity, projectIds: number[]) {
  if (projectIds.length === 0) return new Set<number>();
  if (identity.kind === "api_key") {
    if (!isAdminRole(identity.role)) return new Set<number>();
    if (identity.projectIds.length === 0) return new Set(projectIds);
    return new Set(projectIds.filter((id) => identity.projectIds.includes(id)));
  }
  const placeholders = projectIds.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT project_id FROM project_members
       WHERE user_id = ? AND role = 'admin' AND project_id IN (${placeholders})`
    )
    .all(identity.userId, ...projectIds) as { project_id: number }[];
  return new Set(rows.map((row) => row.project_id));
}

export function isProjectAdmin(identity: Identity, projectId: number) {
  return projectAdminIds(identity, [projectId]).has(projectId);
}

export function canAccessProject(identity: Identity, projectId: number) {
  if (identity.kind === "api_key" && isAdminRole(identity.role)) {
    if (identity.projectIds.length === 0) return true;
    return identity.projectIds.includes(projectId);
  }
  if (identity.kind === "user" && hasPermission(identity, "projects.all")) return true;
  if (identity.kind === "api_key") {
    return identity.projectIds.includes(projectId);
  }
  const row = getDb()
    .prepare(
      "SELECT 1 AS ok FROM project_members WHERE project_id = ? AND user_id = ?"
    )
    .get(projectId, identity.userId) as { ok: number } | undefined;
  return !!row;
}

export function listAccessibleProjectIds(identity: Identity): number[] | "all" {
  if (identity.kind === "api_key" && isAdminRole(identity.role)) {
    return identity.projectIds.length === 0 ? "all" : identity.projectIds;
  }
  if (identity.kind === "user" && hasPermission(identity, "projects.all")) return "all";
  if (identity.kind === "api_key") return identity.projectIds;
  return (
    getDb()
      .prepare("SELECT project_id FROM project_members WHERE user_id = ?")
      .all(identity.userId) as { project_id: number }[]
  ).map((r) => r.project_id);
}

export function requireAdmin(identity: Identity) {
  return isAdminRole(identity.role);
}
