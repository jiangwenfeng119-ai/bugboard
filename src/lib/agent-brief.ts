import { markdownSection } from "./handbook-memory";
import { waitedDays } from "./work-board";
import type { BugStatus } from "./types";

export type AgentDispatchSnap = {
  status: "pending" | "sent" | "failed" | "skipped" | "queued" | "running";
  detail: string;
};

export type AgentBrief = {
  classification: string;
  stopped: string;
  waiting: string;
  read: string;
};

type BriefEvent = { to_status: string; note?: string | null };

const BUSY = new Set(["pending", "queued", "running"]);
const READ_MAX = 180;

export function agentBrief(input: {
  status: BugStatus;
  productManager?: string;
  reporterName?: string;
  dispatch?: AgentDispatchSnap | null;
  updatedAt?: string;
  now?: number;
  events: BriefEvent[];
}): AgentBrief {
  return withWaitedDays(briefFor(input), input.updatedAt, input.now);
}

function briefFor(input: {
  status: BugStatus;
  productManager?: string;
  reporterName?: string;
  dispatch?: AgentDispatchSnap | null;
  events: BriefEvent[];
}): AgentBrief {
  const manager = input.productManager?.trim() || "产品经理";
  const reporter = input.reporterName?.trim() || "原报障人";
  const dispatch = input.dispatch ?? null;

  if (input.status === "needs_product") {
    const note = latestNote(input.events, "needs_product");
    return {
      classification: "改产品",
      stopped: `等 ${manager} 点可以做或不做`,
      waiting: manager,
      read: clip(markdownSection(note, "这张单要的是") || markdownSection(note, "建议")),
    };
  }
  if (input.status === "needs_info") {
    const note = latestNote(input.events, "needs_info");
    return {
      classification: "缺材料",
      stopped: `等 ${reporter} 补上还缺的材料`,
      waiting: reporter,
      read: clip(markdownSection(note, "还缺")),
    };
  }
  if (input.status === "ready_to_release") {
    return {
      classification: "等发布",
      stopped: "修复已经提交，还没上到验收环境",
      waiting: "发布",
      read: behaviorOf(input.events, ["ready_to_release"]),
    };
  }
  if (input.status === "awaiting_confirm") {
    return {
      classification: "等验收",
      stopped: `已经发布，等 ${reporter} 按重测说明确认`,
      waiting: reporter,
      read: behaviorOf(input.events, ["awaiting_confirm", "ready_to_release"]),
    };
  }
  if (input.status === "fixing") {
    if (dispatch && BUSY.has(dispatch.status)) {
      return { classification: "故障", stopped: "Agent 正在改", waiting: "没有要人做的事", read: "" };
    }
    if (dispatch?.status === "failed") {
      return {
        classification: "故障",
        stopped: failStop(dispatch.detail),
        waiting: "项目管理员",
        read: "",
      };
    }
    return {
      classification: "故障",
      stopped: "已经接单，还没提交修复说明",
      waiting: "处理人",
      read: "",
    };
  }
  if (input.status === "pending") {
    if (dispatch && BUSY.has(dispatch.status)) {
      return {
        classification: "待处理",
        stopped: "Agent 正在看这张单",
        waiting: "没有要人做的事",
        read: "",
      };
    }
    if (dispatch?.status === "sent") {
      return {
        classification: "待处理",
        stopped: "已经交给 Agent，还没改状态",
        waiting: "处理人",
        read: "",
      };
    }
    if (dispatch?.status === "failed") {
      return {
        classification: "待处理",
        stopped: failStop(dispatch.detail),
        waiting: "项目管理员",
        read: "",
      };
    }
    return {
      classification: "待处理",
      stopped: "还没人接单",
      waiting: "项目管理员",
      read: "",
    };
  }
  if (input.status === "invalid") {
    return {
      classification: "不属实",
      stopped: `等 ${reporter} 认可，或提出异议`,
      waiting: reporter,
      read: clip(latestNote(input.events, "invalid")),
    };
  }
  if (input.status === "confirmed") {
    return { classification: "已确认", stopped: "这张单已经结束", waiting: "没有", read: "" };
  }
  return { classification: "已认可", stopped: "这张单已经结束", waiting: "没有", read: "" };
}

function withWaitedDays(brief: AgentBrief, updatedAt?: string, now?: number): AgentBrief {
  if (!brief.waiting || brief.waiting === "没有" || brief.waiting === "没有要人做的事") {
    return brief;
  }
  const days = waitedDays(updatedAt, now);
  if (days < 1) return brief;
  return { ...brief, waiting: `${brief.waiting} · 已等 ${days} 天` };
}

function behaviorOf(events: BriefEvent[], statuses: string[]) {
  for (const status of statuses) {
    const note = latestNote(events, status);
    const text = markdownSection(note, "现在的表现") || markdownSection(note, "请这样重测");
    if (text) return clip(text);
  }
  return "";
}

function latestNote(events: BriefEvent[], status: string) {
  return [...events].reverse().find((event) => event.to_status === status && event.note?.trim())?.note?.trim() ?? "";
}

function failStop(detail: string) {
  const text = detail.trim().replace(/\s+/g, " ");
  return text ? `Agent 停住了：${text.slice(0, 80)}` : "Agent 停住了";
}

function clip(value: string) {
  return value.trim().replace(/\s+/g, " ").slice(0, READ_MAX);
}
