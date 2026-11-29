import { describe, expect, it } from "vitest";
import { phrasesFromQuote, quoteFromPhrases, splitQuote, titleFromQuote } from "../src/lib/capture-pick";

describe("capture pick", () => {
  it("splits a rambling line into clauses and leaves fillers off", () => {
    const quote =
      "诶诶诶，这个汇总里面，诶诶诶，就是这个，这是把这个留下的才会变成项目。标题、原话和步骤都可以改。";
    const phrases = phrasesFromQuote(quote);
    expect(phrases.map((piece) => [piece.text, piece.on])).toEqual([
      ["诶诶诶", false],
      ["这个汇总里面", true],
      ["诶诶诶", false],
      ["就是这个", true],
      ["这是把这个留下的才会变成项目。", true],
      ["标题、原话和步骤都可以改。", true],
    ]);
    expect(quoteFromPhrases(phrases)).toBe(
      "这个汇总里面，就是这个，这是把这个留下的才会变成项目。标题、原话和步骤都可以改。"
    );
  });

  it("keeps a short line in one piece", () => {
    expect(splitQuote("登录失败。")).toEqual(["登录失败。"]);
    expect(phrasesFromQuote("登录失败。")).toEqual([{ text: "登录失败。", on: true }]);
  });

  it("joins only the checked clauses and closes the sentence", () => {
    expect(
      quoteFromPhrases([
        { text: "优惠券没减", on: true },
        { text: "总价还是一百二", on: false },
        { text: "刷新也一样。", on: true },
      ])
    ).toBe("优惠券没减，刷新也一样。");
  });

  it("does not uncheck a line that is only fillers", () => {
    expect(phrasesFromQuote("嗯嗯，啊啊")).toEqual([
      { text: "嗯嗯", on: true },
      { text: "啊啊", on: true },
    ]);
  });

  it("starts from an empty phrase when nothing was heard", () => {
    expect(phrasesFromQuote("")).toEqual([{ text: "", on: true }]);
    expect(quoteFromPhrases([{ text: "  ", on: true }])).toBe("");
  });

  it("clips the title from the kept quote", () => {
    expect(titleFromQuote("登录失败。")).toBe("登录失败");
    expect(titleFromQuote(`${"啊".repeat(50)}。`)).toHaveLength(42);
  });
});
