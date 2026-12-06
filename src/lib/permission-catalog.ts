import type { Role } from "./types";

export const PERMISSIONS = [
  {
    id: "projects.all",
    group: "账号",
    name: "打开全部项目",
    description: "不在成员名单里也能进入任意项目。",
  },
  {
    id: "admin.enter",
    group: "账号",
    name: "进入管理后台",
    description: "打开管理后台，查看数据分析和问答记录。",
  },
  {
    id: "users.manage",
    group: "账号",
    name: "创建账号",
    description: "开户、改用户名和密码、启用或停用。不能动超级管理员。",
  },
  {
    id: "users.appoint_superadmin",
    group: "账号",
    name: "任命超级管理员",
    description: "把账号设为超级管理员，以及修改、停用或删除超级管理员。",
  },
  {
    id: "projects.create",
    group: "账号",
    name: "创建项目",
    description: "新建项目。",
  },
  {
    id: "projects.delete",
    group: "账号",
    name: "删除项目",
    description: "删除整个项目及其报障。",
  },
  {
    id: "members.manage",
    group: "账号",
    name: "管理项目成员",
    description: "把人加进项目，或改他在项目里是用户还是管理员。",
  },
  {
    id: "keys.user",
    group: "账号",
    name: "签发用户级 API Key",
    description: "创建、修改、删除用户级 Key。用户级 Key 必须绑定项目。",
  },
  {
    id: "keys.admin",
    group: "账号",
    name: "签发管理员级 API Key",
    description: "创建、修改、删除管理员级 Key。",
  },
  {
    id: "bugs.delete",
    group: "账号",
    name: "删除报障",
    description: "删除一张报障及其附件。",
  },
  {
    id: "handbook.edit",
    group: "账号",
    name: "修改项目手册",
    description: "改项目资料、手册、文档和标志。",
  },
  {
    id: "dispatch.configure",
    group: "账号",
    name: "配置分派给 Agent",
    description: "设置叫醒、修理和发布怎么分派，并能手动分派。",
  },
  {
    id: "behavior.configure",
    group: "账号",
    name: "配置项目行为",
    description: "改项目的问答、叫醒和发布行为。",
  },
  {
    id: "bugs.report",
    group: "报障",
    name: "提报",
    description: "新建报障，并在被要求时补充材料。",
  },
  {
    id: "bugs.accept",
    group: "报障",
    name: "接单",
    description: "在能进入的项目里接单、提交修复说明、要求补充、撤回修复。没勾选时，项目成员里的管理员仍然可以。",
  },
  {
    id: "bugs.invalid",
    group: "报障",
    name: "标不属实",
    description: "在能进入的项目里标为不属实，或撤回不属实。没勾选时，项目成员里的管理员仍然可以。",
  },
  {
    id: "bugs.product",
    group: "报障",
    name: "产品确认",
    description: "在能进入的项目里请产品经理确认、点可以做或不做。没勾选时，项目成员里的管理员仍然可以。",
  },
  {
    id: "release.run",
    group: "报障",
    name: "发布",
    description: "在自己担任管理员的项目里发布，或把待发布标成已发布。",
  },
  {
    id: "bugs.verify",
    group: "报障",
    name: "验收",
    description: "作为原报障人确认已修复、打回，或对不属实提出异议、认可。",
  },
] as const;

export type PermissionId = (typeof PERMISSIONS)[number]["id"];

export const PERMISSION_GROUPS = ["账号", "报障"] as const;

const PERMISSION_IDS = new Set<string>(PERMISSIONS.map((item) => item.id));

export function isPermissionId(value: unknown): value is PermissionId {
  return typeof value === "string" && PERMISSION_IDS.has(value);
}

/** 项目成员管理员本来就能做的报障动作。有「创建账号」的人可以勾给别人，不必自己的账号角色上也勾着。 */
export const GRANTABLE_WITHOUT_HOLDING = new Set<PermissionId>([
  "bugs.accept",
  "bugs.invalid",
  "bugs.product",
]);

const USER_GRANTS = new Set<PermissionId>(["bugs.report", "bugs.verify"]);

const ADMIN_GRANTS = new Set<PermissionId>([
  "projects.all",
  "admin.enter",
  "users.manage",
  "projects.create",
  "members.manage",
  "keys.user",
  "handbook.edit",
  "dispatch.configure",
  "behavior.configure",
  "bugs.report",
  "release.run",
  "bugs.verify",
]);

const SUPER_GRANTS = new Set<PermissionId>(PERMISSIONS.map((item) => item.id));

export const SYSTEM_GRANTS: Record<Role, ReadonlySet<PermissionId>> = {
  user: USER_GRANTS,
  admin: ADMIN_GRANTS,
  superadmin: SUPER_GRANTS,
};

export const SYSTEM_ROLE_NAMES: Record<Role, string> = {
  user: "用户",
  admin: "管理员",
  superadmin: "超级管理员",
};

export function isSystemRole(role: string): role is Role {
  return role === "user" || role === "admin" || role === "superadmin";
}
