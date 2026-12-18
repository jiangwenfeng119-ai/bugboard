import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { newBugDraftHref, parseDraftId } from "../src/lib/new-bug-draft-href";

describe("新建报障留在当前页", () => {
  it("在报障列表保存草稿时仍停在报障，不改去工作", () => {
    expect(newBugDraftHref("/projects/8/bugs", "status=pending", 12)).toBe(
      "/projects/8/bugs?status=pending&draft=12",
    );
    expect(newBugDraftHref("/projects/8/bugs", "status=pending&draft=12", null)).toBe(
      "/projects/8/bugs?status=pending",
    );
  });

  it("在工作页保存草稿时仍停在工作", () => {
    expect(newBugDraftHref("/projects/8/work", "", 3)).toBe("/projects/8/work?draft=3");
    expect(newBugDraftHref("/projects/8/work", "draft=3", null)).toBe("/projects/8/work");
  });

  it("从地址读出草稿编号", () => {
    expect(parseDraftId("4")).toBe(4);
    expect(parseDraftId("0")).toBeNull();
    expect(parseDraftId("nope")).toBeNull();
    expect(parseDraftId(undefined)).toBeNull();
  });

  it("点新建报障不会把地址改到工作", () => {
    const panel = fs.readFileSync(
      path.join(process.cwd(), "src/app/projects/[id]/bugs/NewBugPanel.tsx"),
      "utf8",
    );
    expect(panel).not.toContain("/work");
    expect(panel).toContain("newBugDraftHref");
    expect(panel).toContain("scroll: false");
  });

  it("报障列表会按地址里的草稿重新打开，而不是只在工作页打开", () => {
    const bugs = fs.readFileSync(
      path.join(process.cwd(), "src/app/projects/[id]/bugs/page.tsx"),
      "utf8",
    );
    expect(bugs).toContain("parseDraftId");
    expect(bugs).toContain("initialDraftId={draftId}");
  });

  it("工作页的新建报障留在工具条右上角，不掉进正文", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const block = css.match(/\.bb-work-toolbar \{[^}]+\}/)?.[0] ?? "";
    expect(block).toContain("display: grid");
    expect(block).toContain("grid-template-columns: minmax(0, 1fr) auto");
    expect(block).not.toContain("flex-wrap: wrap");
  });

  it("侧栏打开时报障页的按钮仍留在筛选那一行的右侧", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toMatch(
      /body\.bb-sheet-open \.bb-bugs-toolbar:not\(\.bb-work-toolbar\) \{[^}]*flex-wrap:\s*nowrap/,
    );
  });
});
