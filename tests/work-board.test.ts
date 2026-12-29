import { describe, expect, it } from "vitest";
import {
  latestDeclines,
  mirrorNotice,
  plainAskExcerpt,
  splitInvalidByAge,
  splitWorkBugs,
  waitingOn,
} from "../src/lib/work-board";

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
    expect(lanes.invalid.map((bug) => bug.id)).toEqual([5]);
  });

  it("names who is waiting and keeps a week-old invalid apart", () => {
    expect(waitingOn({ status: "awaiting_confirm", reporter_label: "lucy.lu" })).toBe("等 lucy.lu");
    expect(waitingOn({ status: "needs_info", reporter_label: "lucy.lu" })).toBe("等 lucy.lu 补材料");
    expect(
      waitingOn(
        {
          status: "awaiting_confirm",
          reporter_label: "lucy.lu",
          updated_at: "2026-12-01T00:00:00.000Z",
        },
        Date.parse("2026-12-13T00:00:00.000Z")
      )
    ).toBe("等 lucy.lu · 已等 12 天");
    const now = Date.parse("2026-12-07T04:00:00.000Z");
    const split = splitInvalidByAge(
      [
        { id: 1, updated_at: "2026-12-06T04:00:00.000Z" },
        { id: 2, updated_at: "2026-11-20T04:00:00.000Z" },
      ],
      now
    );
    expect(split.recent.map((bug) => bug.id)).toEqual([1]);
    expect(split.stale.map((bug) => bug.id)).toEqual([2]);
  });

  it("turns a markdown table into one readable line and flags a stale mirror", () => {
    expect(plainAskExcerpt("| 模块 | 入口 |\n|------|------|\n| 考勤 | 侧栏 |")).toBe("模块 入口 考勤 侧栏");
    expect(
      mirrorNotice({
        hasRepo: true,
        updatedAt: "2026-11-22T18:27:00.000Z",
        now: Date.parse("2026-12-07T04:00:00.000Z"),
      })
    ).toContain("项目代码停在 2026-11-23");
    expect(
      mirrorNotice({
        hasRepo: true,
        updatedAt: "2026-12-06T04:00:00.000Z",
        now: Date.parse("2026-12-07T04:00:00.000Z"),
      })
    ).toBe("");
    expect(mirrorNotice({ hasRepo: false, updatedAt: null })).toBe("");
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
