import { shanghaiDateKey } from "./time";

export const CONFIRMED_HEADING = "## 已确认的做法";
export const RELEASED_HEADING = "## 已发布";
export const DECISION_HEADING = "## 产品已经点过的";

const SUMMARY_MAX = 160;

export function markdownSection(note: string, title: string) {
  const match = new RegExp(`^##\\s*${escapeRegExp(title)}\\s*$`, "m").exec(note);
  if (!match) return "";
  const rest = note.slice(match.index + match[0].length).replace(/^\n+/, "");
  const next = rest.search(/^##\s+/m);
  const body = (next === -1 ? rest : rest.slice(0, next)).trim();
  return body.replace(/\s+/g, " ");
}

export function confirmedMemoryLine(input: {
  at: string;
  publicId: string;
  title: string;
  note: string;
}) {
  const date = shanghaiDateKey(input.at) || input.at.slice(0, 10);
  const title = oneLine(input.title);
  const behavior = markdownSection(input.note, "现在的表现").slice(0, SUMMARY_MAX);
  const head = `${date} ${input.publicId} ${title}`.trim();
  return behavior ? `${head}：${behavior}` : head;
}

export function decisionBoundaryLine(input: {
  at: string;
  publicId: string;
  title: string;
  conclusion: "accept" | "decline";
}) {
  const date = shanghaiDateKey(input.at) || input.at.slice(0, 10);
  const verb = input.conclusion === "accept" ? "可以做" : "不做";
  return `${date} ${input.publicId} ${verb} ${oneLine(input.title)}`.trim();
}

export function releasedMemoryLine(input: { at: string; publicId: string; title: string }) {
  const date = shanghaiDateKey(input.at) || input.at.slice(0, 10);
  return `${date} ${input.publicId} ${oneLine(input.title)}`.trim();
}

export function appendHandbookEntries(
  current: string,
  heading: string,
  entries: { key: string; line: string }[],
  max: number
) {
  const original = current.trim();
  const fresh = entries
    .map((entry) => ({ key: entry.key.trim(), line: entry.line.trim() }))
    .filter((entry) => entry.key && entry.line);
  if (fresh.length === 0) return original;

  const { prefix, bullets, suffix } = splitSection(original, heading);
  const existing = bullets.join("\n");
  const adding = fresh.filter((entry) => !existing.includes(entry.key));
  if (adding.length === 0) return original;

  let items = [
    ...adding.map((entry) => `- ${entry.line.replace(/^- /, "")}`),
    ...bullets,
  ];
  let next = render(prefix, heading, items, suffix);
  while (next.length > max && items.length > adding.length) {
    items = items.slice(0, -1);
    next = render(prefix, heading, items, suffix);
  }
  while (next.length > max && items.length > 1) {
    items = items.slice(0, -1);
    next = render(prefix, heading, items, suffix);
  }
  if (next.length > max) {
    const bare = render(prefix, heading, [], suffix);
    if (bare.length >= max || items.length === 0) return original;
    const budget = max - render(prefix, heading, ["-"], suffix).length;
    if (budget < 1) return original;
    const trimmed = items[0].slice(0, items[0].length - (next.length - max));
    if (!trimmed.startsWith("- ") || trimmed.length < 3) return original;
    next = render(prefix, heading, [trimmed], suffix);
    if (next.length > max) return original;
  }
  return next;
}

/**
 * 把某个自动块从手册正文里摘出来：`section` 是该标题下的 `- ` 行（原顺序），
 * `body` 是删掉整块后的手写正文（只修剪首尾空白）。
 */
export function stripHandbookSection(text: string, heading: string) {
  const source = String(text || "");
  const headingLine = heading.trim();
  const lines = source.split(/\r?\n/);
  const at = lines.findIndex((line) => line.trim() === headingLine);
  if (at === -1) return { body: source.trim(), section: "" };
  let end = at + 1;
  const bullets: string[] = [];
  while (end < lines.length) {
    const line = lines[end];
    if (line.startsWith("- ")) {
      bullets.push(line.trimEnd());
      end += 1;
      continue;
    }
    if (line.trim() === "") {
      end += 1;
      continue;
    }
    break;
  }
  const prefix = lines.slice(0, at).join("\n").trim();
  const suffix = lines.slice(end).join("\n").trim();
  return {
    body: [prefix, suffix].filter(Boolean).join("\n\n"),
    section: bullets.join("\n"),
  };
}

function render(prefix: string, heading: string, items: string[], suffix: string) {
  const section = [heading, ...items].join("\n");
  return [prefix, section, suffix].filter((part) => part.trim()).join("\n\n");
}

function splitSection(text: string, heading: string) {
  const at = text.indexOf(heading);
  if (at === -1) return { prefix: text, bullets: [] as string[], suffix: "" };
  const prefix = text.slice(0, at).trim();
  const lines = text.slice(at + heading.length).replace(/^\n+/, "").split("\n");
  const bullets: string[] = [];
  const rest: string[] = [];
  let taking = true;
  for (const line of lines) {
    if (taking && (line.startsWith("- ") || line.trim() === "")) {
      if (line.startsWith("- ")) bullets.push(line.trimEnd());
      continue;
    }
    taking = false;
    rest.push(line);
  }
  return { prefix, bullets, suffix: rest.join("\n").trim() };
}

function oneLine(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
