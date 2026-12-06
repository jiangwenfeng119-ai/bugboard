import { describe, expect, it } from "vitest";
import { latestDeclines, splitWorkBugs } from "../src/lib/work-board";

describe("work board grouping", () => {
  it("splits open bugs into fix and product lanes", () => {
    const bugs = [
      { id: 1, status: "pending" },
      { id: 2, status: "needs_product" },
      { id: 3, status: "awaiting_confirm" },
      { id: 4, status: "confirmed" },
      { id: 5, status: "invalid" },
      { id: 6, status: "needs_info" },
    ];
    const lanes = splitWorkBugs(bugs);
    expect(lanes.fix.map((bug) => bug.id)).toEqual([1, 6]);
    expect(lanes.confirm.map((bug) => bug.id)).toEqual([3]);
    expect(lanes.product.map((bug) => bug.id)).toEqual([2]);
  });

  it("keeps a decline only when it is the latest decision for that bug", () => {
    const declines = latestDeclines([
      {
        id: 3,
        bug_id: 9,
        public_id: "HBK2",
        title: "后来可以做",
        conclusion: "accept",
        note: "",
        actor_label: "owner",
        created_at: "2026-11-29T03:00:00.000Z",
      },
      {
        id: 2,
        bug_id: 9,
        public_id: "HBK2",
        title: "后来可以做",
        conclusion: "decline",
        note: "先不做",
        actor_label: "owner",
        created_at: "2026-11-29T02:00:00.000Z",
      },
      {
        id: 1,
        bug_id: 8,
        public_id: "HBK1",
        title: "不做的",
        conclusion: "decline",
        note: "不做",
        actor_label: "owner",
        created_at: "2026-11-29T01:00:00.000Z",
      },
    ]);
    expect(declines.map((item) => item.public_id)).toEqual(["HBK1"]);
  });
});
