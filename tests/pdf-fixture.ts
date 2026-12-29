import zlib from "zlib";

export function samplePdf(text: string, compressed = false) {
  const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = `BT /F1 12 Tf 10 100 Td (${escaped}) Tj ET`;
  const payload = compressed ? zlib.deflateSync(Buffer.from(stream, "latin1")) : Buffer.from(stream, "latin1");
  const filter = compressed ? " /Filter /FlateDecode" : "";
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${payload.length}${filter} >> stream\n`,
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.1\n", "latin1")];
  const offsets = [0];
  let offset = parts[0].length;
  for (const object of objects) {
    offsets.push(offset);
    const buf = Buffer.from(object, "latin1");
    parts.push(buf);
    offset += buf.length;
  }
  parts.push(payload);
  offset += payload.length;
  const tail = Buffer.from("\nendstream\nendobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n", "latin1");
  parts.push(tail);
  offset += tail.length;
  const xrefStart = offset;
  let xref = `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(parts);
}
