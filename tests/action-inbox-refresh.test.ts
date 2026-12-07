import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_INBOX_REFRESH_EVENT,
  notifyActionInboxChanged,
} from "../src/lib/action-inbox-refresh";

describe("action inbox refresh", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does nothing when there is no window", () => {
    expect(() => notifyActionInboxChanged()).not.toThrow();
  });

  it("dispatches a window event the bell can listen for", () => {
    const spy = vi.fn();
    const target = new EventTarget();
    target.addEventListener(ACTION_INBOX_REFRESH_EVENT, spy);
    vi.stubGlobal("window", target);
    notifyActionInboxChanged();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
