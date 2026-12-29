import zlib from "zlib";

const MAX_BYTES = 8_000_000;

function decodeLiteral(raw: string) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next == null) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (next >= "0" && next <= "7") {
      let oct = next;
      for (let n = 0; n < 2 && raw[i + 1] >= "0" && raw[i + 1] <= "7"; n++) {
        oct += raw[++i];
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next === "\n" || next === "\r") {
      if (next === "\r" && raw[i + 1] === "\n") i += 1;
    } else {
      out += next;
    }
  }
  return out;
}

function decodeHex(raw: string) {
  const hex = raw.replace(/\s+/g, "");
  if (!hex || hex.length % 2) return "";
  const buf = Buffer.from(hex, "hex");
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buf.subarray(2));
  }
  return buf.toString("latin1");
}

function inflateMaybe(data: Buffer, dict: string) {
  if (!/\/FlateDecode\b/.test(dict)) return data;
  try {
    return zlib.inflateSync(data);
  } catch {
    try {
      return zlib.inflateRawSync(data);
    } catch {
      return data;
    }
  }
}

function streamPayloads(buffer: Buffer) {
  const latin = buffer.toString("latin1");
  const payloads: string[] = [];
  const re = /stream(?:\r\n|\n|\r)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(latin))) {
    const start = match.index + match[0].length;
    const end = latin.indexOf("endstream", start);
    if (end < 0) break;
    const dictStart = Math.max(0, latin.lastIndexOf("<<", match.index));
    const dict = latin.slice(dictStart, match.index);
    let data = buffer.subarray(start, end);
    if (data.length >= 2 && data[data.length - 2] === 0x0d && data[data.length - 1] === 0x0a) {
      data = data.subarray(0, data.length - 2);
    } else if (data.length >= 1 && (data[data.length - 1] === 0x0a || data[data.length - 1] === 0x0d)) {
      data = data.subarray(0, data.length - 1);
    }
    payloads.push(inflateMaybe(data, dict).toString("latin1"));
    re.lastIndex = end + 9;
  }
  if (payloads.length === 0) payloads.push(latin);
  return payloads;
}

function collectText(content: string) {
  const parts: string[] = [];
  const token =
    /\((?:\\.|[^\\)])*\)\s*Tj|\[(?:[^\]]*)\]\s*TJ|<([0-9A-Fa-f\s]+)>\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = token.exec(content))) {
    const raw = match[0];
    if (raw.startsWith("[")) {
      const inner = raw.slice(1, raw.lastIndexOf("]"));
      const bits: string[] = [];
      const piece = /\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>/g;
      let item: RegExpExecArray | null;
      while ((item = piece.exec(inner))) {
        if (item[0].startsWith("(")) bits.push(decodeLiteral(item[0].slice(1, -1)));
        else bits.push(decodeHex(item[1] || ""));
      }
      if (bits.length) parts.push(bits.join(""));
    } else if (raw.startsWith("(")) {
      parts.push(decodeLiteral(raw.slice(1, raw.lastIndexOf(")"))));
    } else {
      parts.push(decodeHex(match[1] || ""));
    }
  }
  return parts.join("\n");
}

function tidy(text: string) {
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function usable(text: string) {
  const compact = text.replace(/\s+/g, "");
  if (!compact) return "";
  let bad = 0;
  for (const ch of compact) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 0xfffd) bad += 1;
  }
  if (compact.length >= 8 && bad / compact.length > 0.3) return "";
  return tidy(text);
}

function printableFragments(text: string) {
  const runs = text
    .split(/[^\u0020-\u007e\u00a0-\u024f\u4e00-\u9fff\u3000-\u303f\uff00-\uffef\n\r\t]+/)
    .map((part) => part.trim())
    .filter((part) => part.replace(/\s+/g, "").length >= 4);
  return tidy(runs.join("\n"));
}

function homemadeExtract(buffer: Buffer) {
  const joined = streamPayloads(buffer).map(collectText).filter(Boolean).join("\n");
  return usable(joined) || printableFragments(joined);
}

async function libraryExtract(buffer: Buffer) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(Uint8Array.from(buffer));
  try {
    const result = await extractText(pdf, { mergePages: true });
    return usable(typeof result.text === "string" ? result.text : "");
  } finally {
    if (typeof pdf.destroy === "function") await pdf.destroy();
  }
}

function assertPdf(buffer: Buffer) {
  if (buffer.length < 5 || buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new Error("不是有效的 pdf");
  }
  if (buffer.length > MAX_BYTES) throw new Error("pdf 过大");
}

export async function extractPdf(buffer: Buffer): Promise<{ text: string }> {
  assertPdf(buffer);
  try {
    const text = await libraryExtract(buffer);
    if (text) return { text };
  } catch {
    // Fall through to the stream parser when the PDF library cannot read this file.
  }
  return { text: homemadeExtract(buffer) };
}
