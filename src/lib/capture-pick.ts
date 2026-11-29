export type PickPiece = { text: string; on: boolean };

const FILLER = /^(?:诶+|嗯+|啊+|呃+|那个)$/u;

function core(text: string) {
  return text.replace(/[。！？，,\s.!?；;]/gu, "");
}

function isFiller(text: string) {
  const bare = core(text);
  return Boolean(bare) && FILLER.test(bare);
}

function ensurePeriod(text: string) {
  const trimmed = text.trim();
  if (!trimmed || /[。！？.!?]$/u.test(trimmed)) return trimmed;
  return /[\u4e00-\u9fff]/u.test(trimmed) ? `${trimmed}。` : `${trimmed}.`;
}

/** Split a spoken draft into clauses the reviewer can keep or drop. */
export function splitQuote(quote: string): string[] {
  const trimmed = quote.trim();
  if (!trimmed) return [];
  const sentences = trimmed
    .split(/(?<=[。！？!?；;\n])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const sentence of sentences) {
    const end = sentence.match(/[。！？!?；;]$/u)?.[0] ?? "";
    const body = end ? sentence.slice(0, -end.length) : sentence;
    const bits = body
      .split(/[，,]/u)
      .map((part) => part.trim())
      .filter(Boolean);
    if (bits.length <= 1) {
      out.push(sentence);
      continue;
    }
    bits.forEach((bit, index) => {
      out.push(index === bits.length - 1 && end ? `${bit}${end}` : bit);
    });
  }
  return out;
}

/** Fillers start unchecked. If that would leave nothing, keep every clause. */
export function phrasesFromQuote(quote: string): PickPiece[] {
  const parts = splitQuote(quote);
  if (!parts.length) return [{ text: "", on: true }];
  const marked = parts.map((text) => ({ text, on: !isFiller(text) }));
  if (marked.some((piece) => piece.on)) return marked;
  return marked.map((piece) => ({ ...piece, on: true }));
}

export function quoteFromPhrases(pieces: PickPiece[]): string {
  const kept = pieces
    .filter((piece) => piece.on)
    .map((piece) => piece.text.trim())
    .filter(Boolean);
  if (!kept.length) return "";
  const joined = kept.reduce((acc, part, index) => {
    if (index === 0) return part;
    const prev = kept[index - 1] ?? "";
    if (/[。！？!?；;\n]$/u.test(prev)) return `${acc}${part}`;
    return `${acc}，${part}`;
  }, "");
  return ensurePeriod(joined);
}

export function titleFromQuote(quote: string) {
  const bare = quote.replace(/[。！？.!?]+$/u, "").trim();
  return Array.from(bare).slice(0, 42).join("");
}
