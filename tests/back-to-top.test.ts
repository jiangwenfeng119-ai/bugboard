import { describe, expect, it } from "vitest";
import {
  BACK_TO_TOP_THRESHOLD_PX,
  BACK_TO_TOP_Z_INDEX,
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
