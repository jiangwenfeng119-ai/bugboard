import { hasPermission } from "./permissions";
import type { ActorType, BugStatus, Identity } from "./types";

export { isAdminRole } from "./roles";

export type TransitionAction =
  | "start_fix"
  | "mark_invalid"
  | "request_product"
  | "decline_product"
  | "accept_product"
  | "request_info"
  | "provide_info"
  | "submit_fix"
  | "confirm_fix"
  | "reject_fix"
  | "dispute_invalid"
  | "accept_invalid"
  | "reopen_invalid"
  | "withdraw_fix"
  | "release_return"
  | "release_hold"
  | "release_fixes";

export type TransitionSpec = {
  from: BugStatus[];
  to: BugStatus;
  action: TransitionAction;
  who: "admin" | "reporter";
  noteRequired: boolean;
};

export const TRANSITIONS: TransitionSpec[] = [
  {
    from: ["pending"],
    to: "fixing",
    action: "start_fix",
    who: "admin",
    noteRequired: false,
  },
  {
    from: ["pending", "fixing"],
    to: "invalid",
    action: "mark_invalid",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["pending", "fixing"],
    to: "needs_product",
    action: "request_product",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["needs_product"],
    to: "invalid",
    action: "decline_product",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["needs_product"],
    to: "fixing",
    action: "accept_product",
    who: "admin",
    noteRequired: false,
  },
  {
    from: ["pending", "fixing", "needs_product"],
    to: "needs_info",
    action: "request_info",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["needs_info"],
    to: "pending",
    action: "provide_info",
    who: "reporter",
    noteRequired: true,
  },
  {
    from: ["fixing"],
    to: "ready_to_release",
    action: "submit_fix",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["ready_to_release"],
    to: "awaiting_confirm",
    action: "release_fixes",
    who: "admin",
    noteRequired: false,
  },
  {
    from: ["awaiting_confirm"],
    to: "confirmed",
    action: "confirm_fix",
    who: "reporter",
    noteRequired: false,
  },
  {
    from: ["awaiting_confirm"],
    to: "pending",
    action: "reject_fix",
    who: "reporter",
    noteRequired: true,
  },
  {
    from: ["invalid"],
    to: "pending",
    action: "dispute_invalid",
    who: "reporter",
    noteRequired: true,
  },
  {
    from: ["invalid"],
    to: "acknowledged",
    action: "accept_invalid",
    who: "reporter",
    noteRequired: false,
  },
  {
    from: ["invalid"],
    to: "pending",
    action: "reopen_invalid",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["ready_to_release"],
    to: "fixing",
    action: "withdraw_fix",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["ready_to_release"],
    to: "pending",
    action: "release_return",
    who: "admin",
    noteRequired: true,
  },
  {
    from: ["ready_to_release"],
    to: "fixing",
    action: "release_hold",
    who: "admin",
    noteRequired: true,
  },
];

export function findTransition(action: TransitionAction, from: BugStatus) {
  return TRANSITIONS.find((t) => t.action === action && t.from.includes(from));
}

export function isReporter(
  identity: Identity,
  reporterType: ActorType,
  reporterId: number
) {
  if (identity.kind === "user") {
    return reporterType === "user" && reporterId === identity.userId;
  }
  return reporterType === "api_key" && reporterId === identity.apiKeyId;
}

function canConfirmFix(
  identity: Identity,
  reporterType: ActorType,
  reporterId: number,
  asAdmin: boolean
) {
  if (isReporter(identity, reporterType, reporterId)) return true;
  return asAdmin && reporterType === "api_key";
}

function mayAdmin(
  action: TransitionAction,
  asAdmin: boolean,
  adminActions?: ReadonlySet<TransitionAction>
) {
  return asAdmin || !!adminActions?.has(action);
}

function mayReport(identity: Identity, action: TransitionAction) {
  if (action === "provide_info") {
    return hasPermission(identity, "bugs.report") || hasPermission(identity, "bugs.verify");
  }
  return hasPermission(identity, "bugs.verify");
}

export function allowedActions(
  identity: Identity,
  status: BugStatus,
  reporterType: ActorType,
  reporterId: number,
  asAdmin: boolean,
  adminActions?: ReadonlySet<TransitionAction>
): TransitionAction[] {
  const reporter = isReporter(identity, reporterType, reporterId);
  return TRANSITIONS.filter((t) => {
    if (!t.from.includes(status)) return false;
    if (t.action === "confirm_fix") {
      if (!canConfirmFix(identity, reporterType, reporterId, asAdmin)) return false;
      if (reporter && !hasPermission(identity, "bugs.verify")) return false;
      return true;
    }
    if (t.who === "admin") return mayAdmin(t.action, asAdmin, adminActions);
    return reporter && mayReport(identity, t.action);
  }).map((t) => t.action);
}

/** 待产品经理确认时要求补充后，报障人补完回到待产品经理确认；否则回到待处理。 */
export function provideInfoTarget(requestInfoFrom?: BugStatus | null): BugStatus {
  return requestInfoFrom === "needs_product" ? "needs_product" : "pending";
}

export function validateTransition(params: {
  action: TransitionAction;
  from: BugStatus;
  identity: Identity;
  reporterType: ActorType;
  reporterId: number;
  note?: string | null;
  asAdmin: boolean;
  adminActions?: ReadonlySet<TransitionAction>;
  requestInfoFrom?: BugStatus | null;
}): { ok: true; to: BugStatus } | { ok: false; error: string } {
  const spec = findTransition(params.action, params.from);
  if (!spec) {
    return { ok: false, error: "当前状态不允许该操作" };
  }
  const admin = mayAdmin(params.action, params.asAdmin, params.adminActions);
  if (spec.who === "admin" && !admin) {
    return { ok: false, error: "需要管理员权限" };
  }
  if (spec.action === "confirm_fix") {
    if (
      !canConfirmFix(
        params.identity,
        params.reporterType,
        params.reporterId,
        params.asAdmin
      )
    ) {
      return {
        ok: false,
        error:
          params.reporterType === "api_key"
            ? "仅原报障人或该项目的管理员可确认 Agent 提交的报障"
            : "仅原报障人可执行此操作",
      };
    }
    if (
      isReporter(params.identity, params.reporterType, params.reporterId) &&
      !hasPermission(params.identity, "bugs.verify")
    ) {
      return { ok: false, error: "没有验收权限" };
    }
  } else if (spec.who === "reporter") {
    if (!isReporter(params.identity, params.reporterType, params.reporterId)) {
      return { ok: false, error: "仅原报障人可执行此操作" };
    }
    if (!mayReport(params.identity, spec.action)) {
      return {
        ok: false,
        error: spec.action === "provide_info" ? "没有提报权限" : "没有验收权限",
      };
    }
  }
  if (spec.noteRequired && !params.note?.trim()) {
    return { ok: false, error: "请填写说明" };
  }
  if (params.action === "provide_info") {
    return { ok: true, to: provideInfoTarget(params.requestInfoFrom) };
  }
  return { ok: true, to: spec.to };
}

export const ACTION_LABEL: Record<TransitionAction, string> = {
  start_fix: "接单（开始修复）",
  mark_invalid: "标为不属实",
  request_product: "请产品经理确认",
  decline_product: "不做，标为不属实",
  accept_product: "可以做",
  request_info: "要求补充",
  provide_info: "补充材料",
  submit_fix: "提交修复说明",
  confirm_fix: "确认已修复",
  reject_fix: "仍有问题",
  dispute_invalid: "提出异议",
  accept_invalid: "认可不属实",
  reopen_invalid: "撤回不属实",
  withdraw_fix: "撤回修复提交",
  release_return: "发布退回",
  release_hold: "发布拦住",
  release_fixes: "发布后待确认",
};
