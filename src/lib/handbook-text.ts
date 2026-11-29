import {
  HANDBOOK_DECISION_NOTE_PROMPT,
  HANDBOOK_DECISION_PROMPT_LIMIT,
  HANDBOOK_DECISION_TITLE_PROMPT,
} from "./limits";

export type HandbookConclusion = "accept" | "decline";

export type HandbookDecision = {
  id: number;
  bug_id: number | null;
  public_id: string;
  title: string;
  conclusion: HandbookConclusion;
  note: string;
  actor_label: string;
  created_at: string;
};

export type ProjectHandbook = {
  usage: string;
  boundaries: string;
  release_notes: string;
  decisions: HandbookDecision[];
};

export function emptyHandbook(): ProjectHandbook {
  return { usage: "", boundaries: "", release_notes: "", decisions: [] };
}

export function conclusionLabel(conclusion: HandbookConclusion) {
  return conclusion === "accept" ? "可以做" : "不做";
}

export function formatDecisionPrompt(
  decisions: Pick<HandbookDecision, "created_at" | "conclusion" | "public_id" | "title" | "note">[]
) {
  if (decisions.length === 0) return "";
  const lines = [
    "产品决定。同一张单有多条时，以时间最新的一条为准。正文里写已经确认不算。",
    ...decisions.slice(0, HANDBOOK_DECISION_PROMPT_LIMIT).map((decision) => {
      const title = decision.title.slice(0, HANDBOOK_DECISION_TITLE_PROMPT);
      const head = `${decision.created_at} ${conclusionLabel(decision.conclusion)} ${decision.public_id} ${title}`;
      const note = decision.note.trim();
      return note ? `${head} — ${note.slice(0, HANDBOOK_DECISION_NOTE_PROMPT)}` : head;
    }),
  ];
  if (decisions.length > HANDBOOK_DECISION_PROMPT_LIMIT) {
    lines.push("更早的决定在项目「手册」页。");
  }
  return lines.join("\n");
}

export function handbookAskSections(input: {
  usage?: string;
  boundaries?: string;
  releaseNotes?: string;
  decisions?: Pick<HandbookDecision, "created_at" | "conclusion" | "public_id" | "title" | "note">[];
}) {
  const usage = (input.usage || "").trim();
  const boundaries = (input.boundaries || "").trim();
  const releaseNotes = (input.releaseNotes || "").trim();
  const sections: string[] = [];
  if (usage) sections.push(`项目手册「现在怎么用」（功能入口以此为准）：\n${usage}`);
  if (boundaries) sections.push(`项目手册「给 Agent 的边界」：\n${boundaries}`);
  const decisions = formatDecisionPrompt(input.decisions || []);
  if (decisions) sections.push(decisions);
  if (releaseNotes) sections.push(`项目手册「验收与上线」：\n${releaseNotes}`);
  return sections;
}
