export const TEST_BUG_PREFILL_KEY = "bb-test-bug-prefill";
export const TEST_HANDBOOK_EMPTY = "测试步骤还没写";
export const BUG_BODY_LIMIT = 20_000;

export type TestSurface = "app" | "pc";

export type TestBugPrefill = {
  stepId: number;
  title: string;
  body: string;
  priority: "p2";
  imageUrl?: string;
};

export function surfaceLabel(surface: TestSurface) {
  return surface === "app" ? "在 App 做" : "在 PC 做";
}

export function buildTestBugPrefill(input: {
  surface: TestSurface;
  accountLabel: string;
  flowTitle: string;
  stepPosition: number;
  stepTitle: string;
  action: string;
  expected: string;
  actual: string;
}): TestBugPrefill {
  const title = input.stepTitle.slice(0, 200);
  const account = input.accountLabel.trim();
  const env = [
    surfaceLabel(input.surface),
    account ? `账号 ${account}` : "",
    `${input.flowTitle} 第 ${input.stepPosition} 步`,
  ]
    .filter(Boolean)
    .join("\n");
  let action = input.action;
  let expected = input.expected;
  let actual = input.actual;
  const wrap = (nextAction: string, nextExpected: string, nextActual: string) =>
    `## 环境\n${env}\n\n## 复现步骤\n${nextAction}\n\n## 期望\n${nextExpected}\n\n## 实际\n${nextActual}`;
  while (wrap(action, expected, actual).length > BUG_BODY_LIMIT && expected.length > 0) {
    expected = expected.slice(0, -1);
  }
  while (wrap(action, expected, actual).length > BUG_BODY_LIMIT && action.length > 0) {
    action = action.slice(0, -1);
  }
  while (wrap(action, expected, actual).length > BUG_BODY_LIMIT && actual.length > 0) {
    actual = actual.slice(0, -1);
  }
  return { stepId: 0, title, body: wrap(action, expected, actual), priority: "p2" };
}
