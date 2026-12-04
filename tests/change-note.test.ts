import { describe, expect, it } from "vitest";
import { isVerticallyClamped } from "../src/lib/change-note";

describe("isVerticallyClamped", () => {
  it("is false when content fits", () => {
    expect(isVerticallyClamped({ scrollHeight: 40, clientHeight: 40 })).toBe(false);
    expect(isVerticallyClamped({ scrollHeight: 41, clientHeight: 40 })).toBe(false);
  });

  it("is true when content overflows the clamped box", () => {
    expect(isVerticallyClamped({ scrollHeight: 42, clientHeight: 40 })).toBe(true);
    expect(isVerticallyClamped({ scrollHeight: 120, clientHeight: 36 })).toBe(true);
  });
});
