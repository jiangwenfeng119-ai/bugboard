import type { DispatchRecent, DispatchStatus } from "./dispatch";

/** 报障详情里默认露出的分派条数；更早的可点开查看。 */
export const DISPATCH_HISTORY_PREVIEW = 5;

export type DispatchHistoryItem = DispatchRecent & {
  /** true/false = Agent 是否在这次分派之后改过状态；null = 不适用（失败/未发送/非修理分派） */
  agentMovedStatus: boolean | null;
};

type StatusMoment = {
  actor_type: string;
  created_at: string;
  kind?: string | null;
};

function agentActionApplies(status: DispatchStatus, reason: string, target: string) {
  if (reason === "test" || reason === "organize" || reason === "release") return false;
  if (target === "release_runner") return false;
  // 只有已送达才谈得上「Agent 是否已改状态」；发送中/失败不适用。
  if (status !== "sent") return false;
  return true;
}

/**
 * 历次分派（时间新的在前）。每次分派到下一次分派之间，是否有 API Key 改过状态。
 */
export function annotateDispatchHistory(
  dispatches: DispatchRecent[],
  events: StatusMoment[]
): DispatchHistoryItem[] {
  return dispatches.map((item, index) => {
    if (!agentActionApplies(item.status, item.reason, item.target)) {
      return { ...item, agentMovedStatus: null };
    }
    // 同一次叫醒若同时发本机和云端，createdAt 相同：共用窗口，直到更晚的下一次分派。
    const end =
      dispatches
        .slice(0, index)
        .map((row) => row.createdAt)
        .filter((at) => at > item.createdAt)
        .sort()[0] ?? null;
    const moved = events.some((event) => {
      if (event.actor_type !== "api_key") return false;
      if ((event.kind || "transition") !== "transition") return false;
      if (event.created_at < item.createdAt) return false;
      if (end && event.created_at >= end) return false;
      return true;
    });
    return { ...item, agentMovedStatus: moved };
  });
}

export function visibleDispatchHistory<T>(items: T[], expanded: boolean): T[] {
  if (expanded || items.length <= DISPATCH_HISTORY_PREVIEW) return items;
  return items.slice(0, DISPATCH_HISTORY_PREVIEW);
}

export function agentMovedLabel(moved: boolean | null): string {
  if (moved === true) return "Agent 已改状态";
  if (moved === false) return "Agent 尚未改状态";
  return "";
}
