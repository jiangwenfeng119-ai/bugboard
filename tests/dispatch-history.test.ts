import { describe, expect, it } from "vitest";
import type { DispatchRecent } from "../src/lib/dispatch";
import {
  agentMovedLabel,
  annotateDispatchHistory,
  DISPATCH_HISTORY_PREVIEW,
  visibleDispatchHistory,
} from "../src/lib/dispatch-history";

function item(
  partial: Partial<DispatchRecent> & Pick<DispatchRecent, "id" | "createdAt">
): DispatchRecent {
  return {
    bugId: 1,
    publicId: "BUGBOARD1",
    reason: "created",
    target: "webhook",
    status: "sent",
    detail: "",
    ...partial,
  };
}

describe("annotateDispatchHistory", () => {
  it("marks whether an api key moved status between wakes", () => {
    const history = annotateDispatchHistory(
      [
        item({ id: 2, createdAt: "2026-12-04T12:00:00.000Z" }),
        item({ id: 1, createdAt: "2026-12-04T10:00:00.000Z" }),
      ],
      [
        {
          actor_type: "api_key",
          created_at: "2026-12-04T10:30:00.000Z",
          kind: "transition",
        },
        {
          actor_type: "user",
          created_at: "2026-12-04T12:10:00.000Z",
          kind: "transition",
        },
      ]
    );
    expect(history[0]?.agentMovedStatus).toBe(false);
    expect(history[1]?.agentMovedStatus).toBe(true);
  });

  it("shares the agent-moved window across same-time dual targets", () => {
    const at = "2026-12-04T12:00:00.000Z";
    const history = annotateDispatchHistory(
      [
        item({ id: 2, createdAt: at, target: "cursor" }),
        item({ id: 1, createdAt: at, target: "webhook" }),
      ],
      [
        {
          actor_type: "api_key",
          created_at: "2026-12-04T12:05:00.000Z",
          kind: "transition",
        },
      ]
    );
    expect(history.map((row) => row.agentMovedStatus)).toEqual([true, true]);
  });

  it("skips failed and non-repair wakes", () => {
    const history = annotateDispatchHistory(
      [
        item({
          id: 3,
          createdAt: "2026-12-04T13:00:00.000Z",
          status: "failed",
        }),
        item({
          id: 2,
          createdAt: "2026-12-04T12:00:00.000Z",
          reason: "test",
        }),
        item({
          id: 1,
          createdAt: "2026-12-04T11:00:00.000Z",
          reason: "release",
          target: "release_runner",
        }),
      ],
      [
        {
          actor_type: "api_key",
          created_at: "2026-12-04T13:01:00.000Z",
          kind: "transition",
        },
      ]
    );
    expect(history.map((row) => row.agentMovedStatus)).toEqual([null, null, null]);
  });
});

describe("visibleDispatchHistory", () => {
  it("shows only the preview count until expanded", () => {
    const rows = Array.from({ length: DISPATCH_HISTORY_PREVIEW + 2 }, (_, index) => index);
    expect(visibleDispatchHistory(rows, false)).toHaveLength(DISPATCH_HISTORY_PREVIEW);
    expect(visibleDispatchHistory(rows, true)).toHaveLength(rows.length);
  });
});

describe("agentMovedLabel", () => {
  it("speaks in product language", () => {
    expect(agentMovedLabel(true)).toBe("Agent 已改状态");
    expect(agentMovedLabel(false)).toBe("Agent 尚未改状态");
    expect(agentMovedLabel(null)).toBe("");
  });
});
