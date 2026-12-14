import { describe, expect, it } from "vitest";
import {
  BACK_TO_TOP_THRESHOLD_PX,
  BACK_TO_TOP_Z_INDEX,
  resolveScrollJumpMode,
  shouldShowBackToTop,
} from "../src/lib/back-to-top";

describe("shouldShowBackToTop", () => {
  it("hides at the top of the page", () => {
    expect(shouldShowBackToTop(0)).toBe(false);
  });

  it("hides until the page has scrolled past the threshold", () => {
    expect(shouldShowBackToTop(BACK_TO_TOP_THRESHOLD_PX)).toBe(false);
    expect(shouldShowBackToTop(BACK_TO_TOP_THRESHOLD_PX + 1)).toBe(true);
  });

  it("treats negative scroll as hidden", () => {
    expect(shouldShowBackToTop(-20)).toBe(false);
  });

  it("hides while the new-bug sheet is open so it cannot cover Submit", () => {
    expect(shouldShowBackToTop(BACK_TO_TOP_THRESHOLD_PX + 100, undefined, true)).toBe(
      false
    );
  });
});

describe("BACK_TO_TOP_Z_INDEX", () => {
  it("stays below the side sheet so footer actions remain clickable", () => {
    const sheetZIndex = 35;
    expect(BACK_TO_TOP_Z_INDEX).toBeLessThan(sheetZIndex);
  });
});

describe("resolveScrollJumpMode", () => {
  const longPage = {
    viewportHeight: 800,
    documentHeight: 800 + BACK_TO_TOP_THRESHOLD_PX + 400,
  };

  it("hides on short pages that cannot scroll past the threshold", () => {
    expect(
      resolveScrollJumpMode({
        scrollY: 0,
        viewportHeight: 800,
        documentHeight: 900,
      })
    ).toBe(null);
  });

  it("shows go-to-bottom near the top of a long page", () => {
    expect(
      resolveScrollJumpMode({
        scrollY: 0,
        ...longPage,
      })
    ).toBe("bottom");
    expect(
      resolveScrollJumpMode({
        scrollY: BACK_TO_TOP_THRESHOLD_PX,
        ...longPage,
      })
    ).toBe("bottom");
  });

  it("shows go-to-top after scrolling past the threshold", () => {
    expect(
      resolveScrollJumpMode({
        scrollY: BACK_TO_TOP_THRESHOLD_PX + 1,
        ...longPage,
      })
    ).toBe("top");
  });

  it("shows go-to-top near the bottom of a long page", () => {
    const maxScroll = longPage.documentHeight - longPage.viewportHeight;
    expect(
      resolveScrollJumpMode({
        scrollY: maxScroll,
        ...longPage,
      })
    ).toBe("top");
  });

  it("hides while the new-bug sheet is open", () => {
    expect(
      resolveScrollJumpMode({
        scrollY: 0,
        ...longPage,
        sheetOpen: true,
      })
    ).toBe(null);
    expect(
      resolveScrollJumpMode({
        scrollY: BACK_TO_TOP_THRESHOLD_PX + 100,
        ...longPage,
        sheetOpen: true,
      })
    ).toBe(null);
  });

  it("treats negative scroll as near the top", () => {
    expect(
      resolveScrollJumpMode({
        scrollY: -20,
        ...longPage,
      })
    ).toBe("bottom");
  });
});
