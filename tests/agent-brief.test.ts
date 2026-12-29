import { describe, expect, it } from "vitest";
import { agentBrief } from "../src/lib/agent-brief";

const fixNote = [
  "## 原来的问题",
  "点保存没有反应",
  "",
  "## 为什么会这样",
  "点下去没有提交",
  "",
  "## 改了什么",
  "点下去会提交",
  "",
  "## 现在的表现",
  "点保存之后列表里能看到这条",
  "",
  "## 请这样重测",
  "1. 打开列表",
].join("\n");

describe("agent brief", () => {
  it("says a product request is waiting on the named product manager", () => {
    const brief = agentBrief({
      status: "needs_product",
      productManager: "Marshal",
      events: [
        {
          to_status: "needs_product",
          note: "## 现在的做法\n列表没有删除\n\n## 这张单要的是\n建错的会议可以删除\n\n## 建议\n先不做",
        },
      ],
    });
    expect(brief.classification).toBe("改产品");
    expect(brief.stopped).toBe("等 Marshal 点可以做或不做");
    expect(brief.waiting).toBe("Marshal");
    expect(brief.read).toBe("建错的会议可以删除");
  });

  it("says a pending bug with a failed wake is stopped for the project admin", () => {
    const brief = agentBrief({
      status: "pending",
      dispatch: { status: "failed", detail: "处理端没有应答" },
      events: [],
    });
    expect(brief.classification).toBe("待处理");
    expect(brief.stopped).toContain("处理端没有应答");
    expect(brief.waiting).toBe("项目管理员");
    expect(brief.read).toBe("");
  });

  it("says the agent is reading a pending bug while the wake is running", () => {
    const brief = agentBrief({
      status: "pending",
      dispatch: { status: "running", detail: "" },
      events: [],
    });
    expect(brief.stopped).toBe("Agent 正在看这张单");
    expect(brief.waiting).toBe("没有要人做的事");
  });

  it("says an accepted fix is in progress when the agent is running", () => {
    const brief = agentBrief({
      status: "fixing",
      dispatch: { status: "queued", detail: "" },
      events: [],
    });
    expect(brief.classification).toBe("故障");
    expect(brief.stopped).toBe("Agent 正在改");
    expect(brief.waiting).toBe("没有要人做的事");
  });

  it("quotes the current behavior while the fix waits for release", () => {
    const brief = agentBrief({
      status: "ready_to_release",
      events: [{ to_status: "ready_to_release", note: fixNote }],
    });
    expect(brief.classification).toBe("等发布");
    expect(brief.waiting).toBe("发布");
    expect(brief.read).toBe("点保存之后列表里能看到这条");
  });

  it("asks the reporter to retest after release", () => {
    const brief = agentBrief({
      status: "awaiting_confirm",
      events: [
        { to_status: "ready_to_release", note: fixNote },
        { to_status: "awaiting_confirm", note: "已随发布进入待确认" },
      ],
    });
    expect(brief.classification).toBe("等验收");
    expect(brief.waiting).toBe("原报障人");
    expect(brief.read).toBe("点保存之后列表里能看到这条");
  });

  it("names the reporter who has to retest or accept an invalid report", () => {
    const confirm = agentBrief({
      status: "awaiting_confirm",
      reporterName: "lucy.lu",
      events: [{ to_status: "ready_to_release", note: fixNote }],
    });
    expect(confirm.waiting).toBe("lucy.lu");
    expect(confirm.stopped).toContain("lucy.lu");
    const waited = agentBrief({
      status: "awaiting_confirm",
      reporterName: "lucy.lu",
      updatedAt: "2026-12-01T00:00:00.000Z",
      now: Date.parse("2026-12-13T00:00:00.000Z"),
      events: [{ to_status: "ready_to_release", note: fixNote }],
    });
    expect(waited.waiting).toBe("lucy.lu · 已等 12 天");
    const invalid = agentBrief({
      status: "invalid",
      reporterName: "lucy.lu",
      events: [{ to_status: "invalid", note: "下拉本来就是空的" }],
    });
    expect(invalid.waiting).toBe("lucy.lu");
  });

  it("leaves a finished bug with nothing for a person to do", () => {
    const brief = agentBrief({ status: "confirmed", events: [] });
    expect(brief.classification).toBe("已确认");
    expect(brief.waiting).toBe("没有");
  });
});
