import zlib from "zlib";

const MAX_LIST = 200;
const MAX_FILE_UNCOMPRESSED = 8_000_000;
const MAX_TOTAL_UNCOMPRESSED = 16_000_000;

export type ZipListedFile = {
  name: string;
  uncompressed: number;
};

function safeZipName(name: string) {
  const normalized = name.replace(/\\/g, "/").trim();
  if (!normalized || normalized.endsWith("/")) return "";
  if (normalized.startsWith("/") || normalized.split("/").some((part) => part === "..")) return "";
  return normalized;
}

function findEocd(buf: Buffer) {
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

export function listZipFiles(buf: Buffer): ZipListedFile[] {
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error("不是有效的 zip");
  const count = buf.readUInt16LE(eocd + 8);
  if (count === 0xffff) throw new Error("不支持 zip64");
  let offset = buf.readUInt32LE(eocd + 16);
  const files: ZipListedFile[] = [];
  for (let n = 0; n < count && files.length < MAX_LIST; n++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("zip 中央目录损坏");
    }
    const uncompressed = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const name = safeZipName(buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8"));
    offset += 46 + nameLen + extraLen + commentLen;
    if (!name) continue;
    files.push({ name, uncompressed });
  }
  return files;
}

export function readZipFile(buf: Buffer, wanted: string): Buffer | null {
  const eocd = findEocd(buf);
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 8);
  if (count === 0xffff) return null;
  let offset = buf.readUInt32LE(eocd + 16);
  let inflated = 0;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const uncompressed = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOff = buf.readUInt32LE(offset + 42);
    const rawName = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    const name = safeZipName(rawName);
    offset += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    if (uncompressed > MAX_FILE_UNCOMPRESSED) return null;
    if (localOff + 30 > buf.length) return null;
    const localNameLen = buf.readUInt16LE(localOff + 26);
    const localExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) return null;
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) {
      data = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_FILE_UNCOMPRESSED });
    } else return null;
    if (data.length > MAX_FILE_UNCOMPRESSED) return null;
    inflated += data.length;
    if (inflated > MAX_TOTAL_UNCOMPRESSED) return null;
    return data;
  }
  return null;
}
