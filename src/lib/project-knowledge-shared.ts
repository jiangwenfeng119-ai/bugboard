/**
 * 知识条目的类型、常量与纯函数（可在客户端组件和服务端共用）。
 * 不引入数据库或 Node 模块，避免客户端组件把 better-sqlite3 打进包里。
 */
export type KnowledgeCategory = "concept" | "flow" | "rule" | "boundary" | "faq" | "history";
export type KnowledgeSourceKind = "manual" | "ask_run" | "bug" | "decision";

export type ProjectKnowledge = {
  id: number;
  project_id: number;
  category: KnowledgeCategory;
  title: string;
  body: string;
  source_kind: KnowledgeSourceKind;
  source_id: number | null;
  source_label: string;
  file_refs: string[];
  actor_type: "user" | "api_key" | null;
  actor_id: number | null;
  actor_label: string;
  created_at: string;
  updated_at: string;
};

export type KnowledgeLite = Pick<
  ProjectKnowledge,
  "id" | "category" | "title" | "body" | "updated_at"
>;

export const KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  "concept",
  "flow",
  "rule",
  "boundary",
  "faq",
  "history",
];

export const KNOWLEDGE_CATEGORY_LABEL: Record<KnowledgeCategory, string> = {
  concept: "概念",
  flow: "流程与做法",
  rule: "规则",
  boundary: "边界",
  faq: "常见问题",
  history: "历史记录",
};

export const USER_KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  "concept",
  "flow",
  "rule",
  "boundary",
  "faq",
];

export const KNOWLEDGE_CATEGORY_ORDER: Record<KnowledgeCategory, number> = {
  concept: 0,
  flow: 1,
  rule: 2,
  boundary: 3,
  faq: 4,
  history: 5,
};

export function normalizeKnowledgeText(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function extractFileRefs(textValue: string): string[] {
  const pattern = /(?:^|[^\w./-])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,8})/g;
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const match of textValue.matchAll(pattern)) {
    const ref = match[1];
    if (!ref || ref.includes("..") || ref.length > 180) continue;
    if (seen.has(ref)) continue;
    seen.add(ref);
    refs.push(ref);
    if (refs.length >= 20) break;
  }
  return refs;
}

const STOP_CHARS = /[\s,，。.!?！？:：;；、'"“”‘’()（）[\]【】{}<>《》—\-_/\\|~`·]+/;

export function knowledgeTerms(question: string): string[] {
  const norm = normalizeKnowledgeText(question);
  const tokens = norm.split(STOP_CHARS).filter((token) => token.length >= 2);
  const terms = new Set<string>();
  for (const token of tokens) {
    terms.add(token);
    // 中文长句补 2 字滑窗，避免整句匹配不上
    if (/[\u4e00-\u9fff]/.test(token) && Array.from(token).length > 2) {
      const chars = Array.from(token);
      for (let i = 0; i + 2 <= chars.length; i += 1) {
        terms.add(`${chars[i]}${chars[i + 1]}`);
      }
    }
  }
  return [...terms];
}

export function scoreKnowledgeItem(
  question: string,
  item: Pick<ProjectKnowledge, "category" | "title" | "body">,
  terms: string[]
): number {
  const q = normalizeKnowledgeText(question);
  const title = item.title.toLowerCase();
  const body = item.body.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (!term) continue;
    if (title.includes(term) || (q && title.includes(q))) score += 3;
    else if (body.includes(term)) score += 1;
  }
  if (score === 0) return 0;
  // 概念、规则、边界类命中时加权 +1；没命中任何词的条目不带。
  if (item.category === "concept" || item.category === "rule" || item.category === "boundary") {
    score += 1;
  }
  return score;
}

const KNOWLEDGE_ASK_MAX = 8;
const KNOWLEDGE_EXCERPT_MAX = 500;
const KNOWLEDGE_SECTION_MAX = 3500;

export type KnowledgeAskSelection = {
  item: KnowledgeLite;
  excerpt: string;
};

export function selectKnowledgeForAsk(
  question: string,
  items: KnowledgeLite[]
): KnowledgeAskSelection[] {
  const terms = knowledgeTerms(question);
  const scored = items
    .map((item) => ({ item, score: scoreKnowledgeItem(question, item, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.item.updated_at.localeCompare(a.item.updated_at);
    });

  const selected: KnowledgeAskSelection[] = [];
  let used = 0;
  for (const entry of scored.slice(0, KNOWLEDGE_ASK_MAX)) {
    const excerpt = entry.item.body.trim().slice(0, KNOWLEDGE_EXCERPT_MAX);
    const rendered = `「${entry.item.title}」（${KNOWLEDGE_CATEGORY_LABEL[entry.item.category]}）：${excerpt}`;
    if (used + rendered.length > KNOWLEDGE_SECTION_MAX && selected.length > 0) break;
    used += rendered.length;
    selected.push({ item: entry.item, excerpt });
  }
  return selected;
}

export function knowledgeForAskPrompt(question: string, items: KnowledgeLite[]) {
  return selectKnowledgeForAsk(question, items).map((entry) => ({
    title: entry.item.title,
    categoryLabel: KNOWLEDGE_CATEGORY_LABEL[entry.item.category],
    excerpt: entry.excerpt,
  }));
}

export function knowledgeSourceHref(
  item: Pick<ProjectKnowledge, "source_kind" | "source_id">,
  options: { canOpenAsk?: boolean } = {}
) {
  if (!item.source_id) return "";
  if (item.source_kind === "bug" || item.source_kind === "decision") {
    return `/bugs/${item.source_id}`;
  }
  if (item.source_kind === "ask_run" && options.canOpenAsk) {
    return `/admin?tab=asks&run=${item.source_id}`;
  }
  return "";
}
