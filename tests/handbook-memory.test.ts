import { describe, expect, it } from "vitest";
import {
  CONFIRMED_HEADING,
  appendHandbookEntries,
  confirmedMemoryLine,
  markdownSection,
  releasedMemoryLine,
} from "../src/lib/handbook-memory";

describe("handbook memory text", () => {
  it("keeps the human text and puts the newest confirmation first", () => {
    const first = appendHandbookEntries(
      "登录后先看项目列表。",
      CONFIRMED_HEADING,
      [{ key: "HBK1", line: "2026-11-28 HBK1 旧的：旧表现" }],
      8000
    );
    const next = appendHandbookEntries(
      first,
      CONFIRMED_HEADING,
      [{ key: "HBK2", line: "2026-11-29 HBK2 新的：新表现" }],
      8000
    );
    expect(next.startsWith("登录后先看项目列表。")).toBe(true);
    expect(next.indexOf("HBK2")).toBeLessThan(next.indexOf("HBK1"));
    expect(next).toContain(CONFIRMED_HEADING);
  });

  it("does not add the same bug twice", () => {
    const once = appendHandbookEntries(
      "",
      CONFIRMED_HEADING,
      [{ key: "HBK1", line: "2026-11-29 HBK1 标题：表现" }],
      8000
    );
    const twice = appendHandbookEntries(
      once,
      CONFIRMED_HEADING,
      [{ key: "HBK1", line: "2026-11-29 HBK1 标题：表现" }],
      8000
    );
    expect(twice).toBe(once);
  });

  it("drops the oldest automatic line when the section is full and keeps the human text", () => {
    const heading = CONFIRMED_HEADING;
    const human = "人手写的用法。";
    const oldLine = "2026-11-01 OLD 旧";
    const current = `${human}\n\n${heading}\n- ${oldLine}`;
    const added = "2026-11-29 NEW 新";
    const max = `${human}\n\n${heading}\n- ${added}`.length;
    const next = appendHandbookEntries(current, heading, [{ key: "NEW", line: added }], max);
    expect(next).toContain(human);
    expect(next).toContain(added);
    expect(next).not.toContain(oldLine);
    expect(next.length).toBeLessThanOrEqual(max);
  });

  it("leaves a full human section unchanged", () => {
    const full = "人".repeat(20);
    const next = appendHandbookEntries(
      full,
      CONFIRMED_HEADING,
      [{ key: "HBK1", line: "2026-11-29 HBK1 标题" }],
      full.length
    );
    expect(next).toBe(full);
  });

  it("builds a confirmation line from 现在的表现", () => {
    const line = confirmedMemoryLine({
      at: "2026-11-29T02:00:00.000Z",
      publicId: "HBK251129001",
      title: "点保存没有反应",
      note: "## 现在的表现\n点保存之后列表里能看到这条\n\n## 请这样重测\n1. 打开列表",
    });
    expect(line).toBe("2026-11-29 HBK251129001 点保存没有反应：点保存之后列表里能看到这条");
    expect(markdownSection("## 还缺\n机型\n\n## 已经查过\n打开过", "还缺")).toBe("机型");
  });

  it("builds a release line from the bug title", () => {
    expect(
      releasedMemoryLine({
        at: "2026-11-29T02:00:00.000Z",
        publicId: "HBK251129001",
        title: "点保存没有反应",
      })
    ).toBe("2026-11-29 HBK251129001 点保存没有反应");
  });
});
