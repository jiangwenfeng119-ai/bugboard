import { describe, expect, it } from "vitest";
import {
  bugDetailHref,
  bugReturnCrumbLabel,
  bugReturnHref,
  parseBugReturnSource,
  parseInboxOpenProject,
} from "../src/lib/bug-return";
import { returnsToListAfterAction } from "../src/app/bugs/[id]/bug-page-actions";

describe("bug return from work / inbox", () => {
  it("parses only work and inbox", () => {
    expect(parseBugReturnSource("work")).toBe("work");
    expect(parseBugReturnSource("inbox")).toBe("inbox");
    expect(parseBugReturnSource("bugs")).toBeNull();
    expect(parseBugReturnSource("")).toBeNull();
    expect(parseBugReturnSource(undefined)).toBeNull();
  });

  it("parses the inbox project to reopen", () => {
    expect(parseInboxOpenProject("8")).toBe(8);
    expect(parseInboxOpenProject("0")).toBeNull();
    expect(parseInboxOpenProject("-1")).toBeNull();
    expect(parseInboxOpenProject("abc")).toBeNull();
    expect(parseInboxOpenProject(undefined)).toBeNull();
  });

  it("builds list hrefs and detail links with from", () => {
    expect(bugReturnHref("work", 8)).toBe("/projects/8/work");
    expect(bugReturnHref("inbox", 8)).toBe("/projects?inbox=8");
    expect(bugReturnCrumbLabel("work")).toBe("工作");
    expect(bugReturnCrumbLabel("inbox")).toBe("待我处理");
    expect(bugDetailHref(456)).toBe("/bugs/456");
    expect(bugDetailHref(456, "work")).toBe("/bugs/456?from=work");
    expect(bugDetailHref(456, "inbox")).toBe("/bugs/456?from=inbox");
    expect(bugDetailHref(456, "inbox", 8)).toBe("/bugs/456?from=inbox&inboxProject=8");
  });

  it("returns after status next-steps, not after supplement", () => {
    expect(returnsToListAfterAction("confirm_fix")).toBe(true);
    expect(returnsToListAfterAction("accept_invalid")).toBe(true);
    expect(returnsToListAfterAction("decline_product")).toBe(true);
    expect(returnsToListAfterAction("accept_product")).toBe(true);
    expect(returnsToListAfterAction("start_fix")).toBe(true);
    expect(returnsToListAfterAction("submit_fix")).toBe(true);
    expect(returnsToListAfterAction("mark_invalid")).toBe(true);
    expect(returnsToListAfterAction("add_supplement")).toBe(false);
  });
});
