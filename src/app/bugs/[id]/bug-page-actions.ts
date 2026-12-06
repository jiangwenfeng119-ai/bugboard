import type { TransitionAction } from "@/lib/state-machine";
import { STATUS_LABEL, type BugStatus } from "@/lib/types";

/** Progress first, then secondary, then destructive — so「下一步」reads as one primary path. */
const ACTION_ORDER: TransitionAction[] = [
  "start_fix",
  "accept_product",
  "provide_info",
  "submit_fix",
  "confirm_fix",
  "reopen_invalid",
  "dispute_invalid",
  "request_product",
  "request_info",
  "withdraw_fix",
  "release_hold",
  "release_return",
  "accept_invalid",
  "mark_invalid",
  "decline_product",
  "reject_fix",
  "release_fixes",
];

const DANGER_ACTIONS = new Set<TransitionAction>([
  "mark_invalid",
  "decline_product",
  "reject_fix",
]);

function rank(action: TransitionAction) {
  const index = ACTION_ORDER.indexOf(action);
  return index === -1 ? ACTION_ORDER.length : index;
}

/** Buttons on the bug page. Release stays on the changes tab and the release runner. */
export function bugPageActions(actions: TransitionAction[]) {
  return actions
    .filter((action) => action !== "release_fixes")
    .slice()
    .sort((a, b) => rank(a) - rank(b));
}

export function isDangerBugAction(action: TransitionAction) {
  return DANGER_ACTIONS.has(action);
}

/** First non-destructive action earns the solid primary button. */
export function primaryBugAction(actions: TransitionAction[]) {
  return actions.find((action) => !DANGER_ACTIONS.has(action)) ?? null;
}

type NextStepAction = TransitionAction | "add_supplement";

/**
 * One solid primary at rest; danger stays quiet until selected.
 * Selected action becomes the only solid fill so humans see what is open.
 */
export function nextStepButtonClass(
  action: NextStepAction,
  opts: { active: NextStepAction | null; primary: TransitionAction | null }
) {
  const selected = opts.active === action;
  if (action !== "add_supplement" && DANGER_ACTIONS.has(action)) {
    return selected ? "bb-btn bb-btn-danger is-selected" : "bb-btn bb-btn-danger-quiet";
  }
  if (selected) return "bb-btn is-selected";
  if (action !== "add_supplement" && action === opts.primary && !opts.active) {
    return "bb-btn";
  }
  return "bb-btn bb-btn-secondary";
}

export function supplementNoteHint(status: BugStatus) {
  if (status === "needs_product") {
    return "写给产品经理：把这张单想要的能力、背景和遗漏说清楚。写完会请处理 Agent 再看一遍，并在时间线里补一段分析。状态仍是待产品经理确认。写已经确认也不算点过「可以做」或「不做」。";
  }
  return "写给处理人和 Agent：补清背景、期望或遗漏的细节。不改变状态，会出现在时间线里。";
}

export function productAgentHold() {
  return "写了补充说明会再叫醒它看一遍，状态仍是待产品经理确认。点「可以做」之后才会去改。";
}

export function statusEventTitle(event: {
  kind: string;
  from_status: BugStatus | null;
  to_status: BugStatus;
  note?: string | null;
}) {
  if (event.kind === "supplement") {
    return (event.note ?? "").includes("## 对照补充说明") ? "进一步分析" : "补充说明";
  }
  if (event.from_status) {
    return `${STATUS_LABEL[event.from_status]} → ${STATUS_LABEL[event.to_status]}`;
  }
  return STATUS_LABEL[event.to_status];
}

export function productWaitCopy(name: string) {
  const who = name.trim() || "产品经理";
  return `等 ${who} 点可以做或不做`;
}

const NOTE_FORM_ACTIONS = new Set<TransitionAction>([
  "mark_invalid",
  "request_product",
  "decline_product",
  "request_info",
  "provide_info",
  "submit_fix",
  "reject_fix",
  "dispute_invalid",
  "reopen_invalid",
  "withdraw_fix",
  "release_return",
  "release_hold",
  "accept_product",
]);

const OPTIONAL_NOTE_ACTIONS = new Set<TransitionAction>(["accept_product"]);

export function opensNoteForm(action: TransitionAction | "add_supplement") {
  if (action === "add_supplement") return true;
  return NOTE_FORM_ACTIONS.has(action);
}

export function noteFieldLabel(action: TransitionAction | "add_supplement") {
  if (action !== "add_supplement" && OPTIONAL_NOTE_ACTIONS.has(action)) {
    return "说明（选填）";
  }
  return "说明（必填）";
}

export function noteIsRequired(action: TransitionAction | "add_supplement") {
  if (action === "add_supplement") return true;
  return !OPTIONAL_NOTE_ACTIONS.has(action);
}

/**
 * From 工作 / 待我处理: after a status next-step succeeds, leave the detail.
 * 补充说明 and priority edits stay on the page.
 */
export function returnsToListAfterAction(action: TransitionAction | "add_supplement") {
  return action !== "add_supplement";
}

export function acceptProductNoteHint() {
  return "可填可不填。确认后才会叫醒处理 Agent；填写内容会一并给到它当作提示。";
}

const STOCK_RETEST_NOTES = new Set([
  "发布后待确认",
  "已随发布进入待确认",
  "提交修复说明",
]);

function meaningfulNote(note?: string | null) {
  const text = note?.trim() ?? "";
  if (!text || STOCK_RETEST_NOTES.has(text)) return "";
  return text;
}

function retestSteps(note: string) {
  const match = /^##\s*请这样重测\s*$/m.exec(note);
  if (!match) return note;
  const rest = note.slice(match.index + match[0].length).replace(/^\n+/, "");
  const next = rest.search(/^##\s+/m);
  const body = (next === -1 ? rest : rest.slice(0, next)).trim();
  return body || note;
}

export function retestNoteFromEvents(
  events: { to_status: string; note?: string | null }[]
) {
  const awaiting = [...events]
    .reverse()
    .find((event) => event.to_status === "awaiting_confirm" && meaningfulNote(event.note));
  if (awaiting) return meaningfulNote(awaiting.note);
  const submitted = [...events]
    .reverse()
    .find((event) => event.to_status === "ready_to_release" && meaningfulNote(event.note));
  return submitted ? retestSteps(meaningfulNote(submitted.note)) : "";
}

export function nextStepIdleCopy(status: BugStatus) {
  if (status === "confirmed" || status === "acknowledged") {
    return "这张单已经结束。可以看时间线，没有下一步。";
  }
  return "这一步暂时轮不到你。可以先看时间线；轮到你时，这里会出现按钮。";
}
