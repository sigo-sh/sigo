import { Inflate } from "fflate";

// 上传压缩包（`.zip` / `.skill`）的安全读取（ADR-0307 §2，SIGLA-2487）：纯函数，两壳即时预览与所有者 DO 落库前复验共用同一份，服务端为准。
// 自己解中央目录（fflate 的 unzip 不给外部属性与标志位，判不了符号链接与加密），只用 fflate 的流式 Inflate 解 deflate 数据。
// 一律整包拒收：不是 zip / ZIP64 / 分卷、条目超 64、符号链接与其他特殊文件、绝对路径 / 盘符 / 反斜杠 / `..` / `.` / 空段、加密条目、
// 不认识的压缩方法、重名条目（不分大小写）、声明的解压总量超 1 MB、单条压缩比异常、实际解压量与声明不符或 CRC 不符（压缩炸弹撒谎）。

/** 上传压缩包本身的上限（字节）：与解压后上限同口径。 */
export const SKILL_ARCHIVE_MAX_BYTES = 1_000_000;
/** 解压后全部条目合计上限（字节）。 */
export const SKILL_ARCHIVE_MAX_UNPACKED_BYTES = 1_000_000;
/** 条目数上限（含目录条目）。 */
export const SKILL_ARCHIVE_MAX_ENTRIES = 64;
/** 单条压缩比上限：文本的正常压缩比在个位数到几十，超过它（且解压后超 {@link RATIO_MIN_BYTES}）即当炸弹拒。 */
export const SKILL_ARCHIVE_MAX_RATIO = 100;
/** 太小的条目不看压缩比（几十字节的重复文本压缩比天然很高）。 */
const RATIO_MIN_BYTES = 4096;
/** 流式解压的输入分块：每块产出至多约 1 MB（deflate 理论上限约 1032:1），超声明即中止，不会先分配巨块。 */
const INFLATE_CHUNK_BYTES = 1024;

export type SkillArchiveIssue =
  | "not_a_zip"
  | "too_large"
  | "too_many_entries"
  | "unsafe_path"
  | "symlink"
  | "encrypted"
  | "unsupported_compression"
  | "compression_ratio"
  | "duplicate_entry"
  | "corrupt";

/** 一个文件条目（目录条目不出现）：`path` 是包内原路径（`/` 分隔、无前导 `/`）。 */
export interface SkillArchiveFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export type SkillArchiveRead =
  | { readonly ok: true; readonly files: readonly SkillArchiveFile[] }
  | { readonly ok: false; readonly issue: SkillArchiveIssue };

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const EOCD_MIN = 22;
const MADE_BY_UNIX = 3;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;

class ArchiveReject extends Error {
  readonly issue: SkillArchiveIssue;

  constructor(issue: SkillArchiveIssue) {
    super(issue);
    this.issue = issue;
  }
}

interface CentralEntry {
  readonly path: string;
  readonly directory: boolean;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

/** 读整个压缩包：先过完全部中央目录检查（拒收优先于解压），再逐条解压并核对长度与 CRC。 */
export function readSkillArchive(bytes: Uint8Array): SkillArchiveRead {
  if (bytes.byteLength > SKILL_ARCHIVE_MAX_BYTES) return { ok: false, issue: "too_large" };
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = centralDirectory(bytes, view);
    const files: SkillArchiveFile[] = [];
    for (const entry of entries) {
      if (entry.directory) continue;
      files.push({ path: entry.path, bytes: extract(bytes, view, entry) });
    }
    return { ok: true, files };
  } catch (error) {
    if (error instanceof ArchiveReject) return { ok: false, issue: error.issue };
    throw error;
  }
}

function centralDirectory(bytes: Uint8Array, view: DataView): CentralEntry[] {
  const eocd = findEndOfCentralDirectory(bytes, view);
  if (eocd === -1) throw new ArchiveReject("not_a_zip");
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const onDisk = view.getUint16(eocd + 8, true);
  const total = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  // 分卷与 ZIP64（字段打满 0xFFFF / 0xFFFFFFFF）都不认：≤ 1 MB 的 skill 用不到
  if (disk !== 0 || cdDisk !== 0 || onDisk !== total) throw new ArchiveReject("not_a_zip");
  if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new ArchiveReject("not_a_zip");
  }
  if (total > SKILL_ARCHIVE_MAX_ENTRIES) throw new ArchiveReject("too_many_entries");
  if (cdOffset + cdSize > eocd) throw new ArchiveReject("corrupt");

  const entries: CentralEntry[] = [];
  const seen = new Set<string>();
  let unpacked = 0;
  let cursor = cdOffset;
  for (let index = 0; index < total; index += 1) {
    if (cursor + 46 > cdOffset + cdSize || view.getUint32(cursor, true) !== SIG_CENTRAL) {
      throw new ArchiveReject("corrupt");
    }
    const madeBy = view.getUint16(cursor + 4, true);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const externalAttributes = view.getUint32(cursor + 38, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameEnd = cursor + 46 + nameLength;
    if (nameEnd > cdOffset + cdSize) throw new ArchiveReject("corrupt");
    const path = decodeName(bytes.subarray(cursor + 46, nameEnd));
    cursor = nameEnd + extraLength + commentLength;

    // 加密：传统加密（bit 0）、强加密（bit 6）、AES（方法 99）
    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || method === 99) {
      throw new ArchiveReject("encrypted");
    }
    if (method !== 0 && method !== 8) throw new ArchiveReject("unsupported_compression");
    const directory = path.endsWith("/");
    if (!safePath(directory ? path.slice(0, -1) : path)) throw new ArchiveReject("unsafe_path");
    if (madeBy >>> 8 === MADE_BY_UNIX) {
      const type = (externalAttributes >>> 16) & S_IFMT;
      if (type === S_IFLNK) throw new ArchiveReject("symlink");
      // 0 = 没写类型（常见）；其余只认普通文件与目录（FIFO / 设备等一律拒）
      if (type !== 0 && type !== S_IFREG && type !== S_IFDIR) throw new ArchiveReject("symlink");
    }
    const key = (directory ? path.slice(0, -1) : path).toLowerCase();
    if (seen.has(key)) throw new ArchiveReject("duplicate_entry");
    seen.add(key);
    if (directory) {
      entries.push({ path, directory, method, crc, compressedSize, size, localOffset });
      continue;
    }
    unpacked += size;
    if (unpacked > SKILL_ARCHIVE_MAX_UNPACKED_BYTES) throw new ArchiveReject("too_large");
    if (size > 0 && compressedSize === 0) throw new ArchiveReject("compression_ratio");
    if (size >= RATIO_MIN_BYTES && size / compressedSize > SKILL_ARCHIVE_MAX_RATIO) {
      throw new ArchiveReject("compression_ratio");
    }
    entries.push({ path, directory, method, crc, compressedSize, size, localOffset });
  }
  return entries;
}

/** 从尾部往前找 EOCD（注释至多 65,535 字节）。 */
function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
  if (bytes.byteLength < EOCD_MIN) return -1;
  const floor = Math.max(0, bytes.byteLength - EOCD_MIN - 0xffff);
  for (let offset = bytes.byteLength - EOCD_MIN; offset >= floor; offset -= 1) {
    if (
      view.getUint32(offset, true) === SIG_EOCD &&
      offset + EOCD_MIN + view.getUint16(offset + 20, true) === bytes.byteLength
    ) {
      return offset;
    }
  }
  return -1;
}

/** 条目名：一律按 UTF-8 严格解码（CP437 的非 ASCII 名字解不出即当不安全路径拒，skill 包不该有）。 */
function decodeName(raw: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw new ArchiveReject("unsafe_path");
  }
}

/** 相对路径、`/` 分隔、无反斜杠 / NUL / 盘符 / 空段 / `.` / `..`。 */
function safePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
  if (path.includes("\\") || path.includes("\u0000")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function extract(bytes: Uint8Array, view: DataView, entry: CentralEntry): Uint8Array {
  const header = entry.localOffset;
  if (header + 30 > bytes.byteLength || view.getUint32(header, true) !== SIG_LOCAL) {
    throw new ArchiveReject("corrupt");
  }
  const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) throw new ArchiveReject("corrupt");
  const data = bytes.subarray(start, end);
  const out = entry.method === 0 ? stored(data, entry.size) : inflate(data, entry.size);
  if (crc32(out) !== entry.crc) throw new ArchiveReject("corrupt");
  return out;
}

function stored(data: Uint8Array, size: number): Uint8Array {
  if (data.byteLength !== size) throw new ArchiveReject("corrupt");
  return data.slice();
}

/** 分块流式解压：累计产出一超过声明大小即中止（压缩炸弹在中央目录里谎报大小）。 */
function inflate(data: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let written = 0;
  let finished = false;
  const stream = new Inflate((chunk, final) => {
    if (written + chunk.byteLength > size) throw new ArchiveReject("compression_ratio");
    out.set(chunk, written);
    written += chunk.byteLength;
    if (final) finished = true;
  });
  try {
    for (let offset = 0; offset < data.byteLength; offset += INFLATE_CHUNK_BYTES) {
      const chunkEnd = Math.min(offset + INFLATE_CHUNK_BYTES, data.byteLength);
      stream.push(data.subarray(offset, chunkEnd), chunkEnd === data.byteLength);
    }
    if (data.byteLength === 0) stream.push(new Uint8Array(0), true);
  } catch (error) {
    if (error instanceof ArchiveReject) throw error;
    throw new ArchiveReject("corrupt");
  }
  if (!finished || written !== size) throw new ArchiveReject("corrupt");
  return out;
}

let crcTable: Uint32Array | null = null;

/** CRC-32（IEEE，zip 用的那个）。 */
export function crc32(bytes: Uint8Array): number {
  if (crcTable === null) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
