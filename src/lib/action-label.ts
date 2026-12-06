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
