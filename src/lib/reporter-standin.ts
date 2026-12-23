import { getDb } from "./db";
import { canAccessProject, hasPermission, isProjectAdmin } from "./permissions";
import { matchesProductManager } from "./product-manager-match";
import { isReporter } from "./state-machine";
import type { ActorType, Identity } from "./types";

export type ReporterStandIn =
  | { kind: "product_manager"; userId: number; label: string }
  | { kind: "project_admin"; label: string };

type UserStandInRow = {
  id: number;
  username: string;
  role: string;
  active: number;
};

export function reporterStillPresent(reporterType: ActorType, reporterId: number) {
  if (reporterType === "user") {
    const row = getDb()
      .prepare("SELECT 1 AS ok FROM users WHERE id = ?")
      .get(reporterId) as { ok: number } | undefined;
    return !!row;
  }
  const row = getDb()
    .prepare("SELECT 1 AS ok FROM api_keys WHERE id = ?")
    .get(reporterId) as { ok: number } | undefined;
  return !!row;
}

function userIdentity(row: UserStandInRow): Identity {
  return {
    kind: "user",
    userId: row.id,
    role: row.role,
    username: row.username,
  };
}

function canTakeReporterWork(identity: Identity) {
  return hasPermission(identity, "bugs.verify") || hasPermission(identity, "bugs.report");
}

/** Living product manager whose name matches the project profile and who can open the project. */
export function findProductManagerStandIn(projectId: number): ReporterStandIn | null {
  const project = getDb()
    .prepare("SELECT product_manager FROM projects WHERE id = ?")
    .get(projectId) as { product_manager: string } | undefined;
  const named = project?.product_manager?.trim() || "";
  if (!named) return null;

  const users = getDb()
    .prepare("SELECT id, username, role, active FROM users WHERE active = 1")
    .all() as UserStandInRow[];
  const matches = users.filter((user) => matchesProductManager(user.username, named));
  if (matches.length !== 1) return null;

  const user = matches[0];
  const identity = userIdentity(user);
  if (!canAccessProject(identity, projectId)) return null;
  if (!canTakeReporterWork(identity)) return null;
  return { kind: "product_manager", userId: user.id, label: user.username };
}

export function resolveReporterStandIn(
  projectId: number,
  reporterType: ActorType,
  reporterId: number
): ReporterStandIn | null {
  if (reporterStillPresent(reporterType, reporterId)) return null;
  return findProductManagerStandIn(projectId) ?? { kind: "project_admin", label: "项目管理员" };
}

export function standInLabel(
  projectId: number,
  reporterType: ActorType,
  reporterId: number,
  reporterLabel: string
) {
  return resolveReporterStandIn(projectId, reporterType, reporterId)?.label || reporterLabel;
}

export function actsAsReporter(
  identity: Identity,
  projectId: number,
  reporterType: ActorType,
  reporterId: number
) {
  if (isReporter(identity, reporterType, reporterId)) return true;
  const standIn = resolveReporterStandIn(projectId, reporterType, reporterId);
  if (!standIn) return false;
  if (standIn.kind === "product_manager") {
    return identity.kind === "user" && identity.userId === standIn.userId;
  }
  return isProjectAdmin(identity, projectId);
}
