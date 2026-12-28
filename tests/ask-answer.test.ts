import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AskAnswer } from "../src/components/AskAnswer";

describe("AskAnswer", () => {
  it("renders markdown and source links, and hides the judgment line", () => {
    const html = renderToStaticMarkup(
      createElement(AskAnswer, {
        text: [
          "**能。** 打开 **变更** 页。",
          "",
          "1. 点 **立即发布**。",
          "",
          "依据：`src/app/projects/[id]/changes/page.tsx`",
          "判断：已经有了",
        ].join("\n"),
        repoUrl: "https://github.com/zx/app",
        branch: "main",
      }),
    );
    expect(html).toContain("<strong>能。</strong>");
    expect(html).toContain("<strong>变更</strong>");
    expect(html).toContain("<ol>");
    expect(html).toContain("https://github.com/zx/app/blob/main/src/app/projects/[id]/changes/page.tsx");
    expect(html).not.toContain("**能。**");
    expect(html).not.toContain("判断：已经有了");
  });

  it("does not show a leaked system prompt", () => {
    const html = renderToStaticMarkup(
      createElement(AskAnswer, {
        text: "你是这个项目的只读助手。不能修改文件，不能提交。",
        repoUrl: "",
        branch: "",
      }),
    );
    expect(html).toBe("");
  });
});
