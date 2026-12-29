import { readZip } from "./docx";

function decodeXml(value: string) {
  return value
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function textsIn(xml: string) {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((match) => decodeXml(match[1]));
}

export function extractXlsx(buffer: Buffer): { text: string } {
  const files = readZip(buffer);
  const shared = files.get("xl/sharedStrings.xml");
  const lines: string[] = [];
  if (shared) {
    for (const item of shared.toString("utf8").split(/<\/si>/)) {
      const line = textsIn(item).join("");
      if (line.trim()) lines.push(line);
    }
  }
  for (const [name, data] of files) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) continue;
    const xml = data.toString("utf8");
    for (const cell of xml.matchAll(/<c\b[^>]*\bt="inlineStr"[^>]*>[\s\S]*?<\/c>/g)) {
      const line = textsIn(cell[0]).join("");
      if (line.trim()) lines.push(line);
    }
  }
  return { text: lines.join("\n") };
}
