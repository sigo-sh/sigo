import { closeSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";

/**
 * 后台命令的落盘日志（SIGLA-2256，规格 §5.4.1，ADR-0277 §3）：头文件写满 `head` 字节后转进尾段，尾段每 `segment` 字节换一个、
 * 只留最近 `segments` 个（缺省 32 MiB + 4 × 8 MiB = 64 MiB 保头尾）。读按「逻辑字节偏移」：头 [0, head)，尾段 k 从
 * `head + k × segment` 起，中间被轮转掉的区间不可读。
 */

const HEAD = "head.log";
const SEGMENT_PREFIX = "tail-";

export type LogLimits = {
  readonly head: number;
  readonly segment: number;
  readonly segments: number;
};

/** 落盘日志：头文件写满 `head` 字节后转进尾段，尾段每 `segment` 字节换一个、只留最近 `segments` 个。 */
export class LogWriter {
  private readonly dir: string;
  private readonly limits: { head: number; segment: number; segments: number };
  private headBytes = 0;
  private headFd: number;
  private segmentIndex = -1;
  private segmentBytes = 0;
  private segmentFd: number | null = null;

  constructor(dir: string, limits: { head: number; segment: number; segments: number }) {
    this.dir = dir;
    this.limits = limits;
    this.headFd = openSync(join(dir, HEAD), "w", 0o600);
  }

  write(chunk: Buffer): void {
    let rest = chunk;
    if (this.headBytes < this.limits.head) {
      const take = Math.min(this.limits.head - this.headBytes, rest.length);
      writeSync(this.headFd, rest, 0, take);
      this.headBytes += take;
      rest = rest.subarray(take);
    }
    while (rest.length > 0) {
      if (this.segmentFd === null || this.segmentBytes >= this.limits.segment) this.nextSegment();
      const take = Math.min(this.limits.segment - this.segmentBytes, rest.length);
      writeSync(this.segmentFd as number, rest, 0, take);
      this.segmentBytes += take;
      rest = rest.subarray(take);
    }
  }

  close(): void {
    closeSync(this.headFd);
    if (this.segmentFd !== null) closeSync(this.segmentFd);
    this.segmentFd = null;
  }

  private nextSegment(): void {
    if (this.segmentFd !== null) closeSync(this.segmentFd);
    this.segmentIndex += 1;
    this.segmentBytes = 0;
    this.segmentFd = openSync(
      join(this.dir, `${SEGMENT_PREFIX}${String(this.segmentIndex)}.log`),
      "w",
      0o600,
    );
    const drop = this.segmentIndex - this.limits.segments;
    if (drop >= 0) rmSync(join(this.dir, `${SEGMENT_PREFIX}${String(drop)}.log`), { force: true });
  }
}

export type Layout = {
  readonly headSize: number;
  readonly segments: readonly { readonly index: number; readonly size: number }[];
  /** 尾部第一段的逻辑起点（没有尾段 = headSize）。 */
  readonly firstTail: number;
  readonly total: number;
};

export function logLayout(dir: string, limits: { head: number; segment: number }): Layout {
  const size = (name: string) => {
    try {
      return statSync(join(dir, name)).size;
    } catch {
      return 0;
    }
  };
  const headSize = size(HEAD);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
  }
  const segments = names
    .flatMap((name) => {
      const match = /^tail-(\d+)\.log$/.exec(name);
      return match === null ? [] : [{ index: Number(match[1]), size: size(name) }];
    })
    .sort((a, b) => a.index - b.index);
  const first = segments[0];
  const last = segments.at(-1);
  if (first === undefined || last === undefined)
    return { headSize, segments, firstTail: headSize, total: headSize };
  return {
    headSize,
    segments,
    firstTail: limits.head + first.index * limits.segment,
    total: limits.head + last.index * limits.segment + last.size,
  };
}

/** 读逻辑区间 [from, from + length)：落在头文件或保留的尾段里（丢掉的中段调用方已跳过）。 */
export function readLogRange(
  dir: string,
  layout: Layout,
  limits: { head: number; segment: number },
  from: number,
  length: number,
): Buffer {
  const parts: Buffer[] = [];
  let position = from;
  let remaining = Math.max(0, length);
  const read = (name: string, offset: number, count: number) => {
    const fd = openSync(join(dir, name), "r");
    try {
      const buffer = Buffer.alloc(count);
      const got = readSync(fd, buffer, 0, count, offset);
      return buffer.subarray(0, got);
    } finally {
      closeSync(fd);
    }
  };
  if (remaining > 0 && position < layout.headSize) {
    const count = Math.min(remaining, layout.headSize - position);
    parts.push(read(HEAD, position, count));
    position += count;
    remaining -= count;
  }
  if (remaining > 0 && position < layout.firstTail) position = layout.firstTail;
  for (const segment of layout.segments) {
    if (remaining <= 0) break;
    const start = limits.head + segment.index * limits.segment;
    const end = start + segment.size;
    if (position >= end || position < start) continue;
    const count = Math.min(remaining, end - position);
    parts.push(read(`${SEGMENT_PREFIX}${String(segment.index)}.log`, position - start, count));
    position += count;
    remaining -= count;
  }
  return Buffer.concat(parts);
}

/**
 * 从头取至多 `max` 个字符，回文本与吃掉的字节数。按 UTF-8 首字节数字节（坏字节按 1 字节、解成 U+FFFD），游标与真实字节严格对齐；
 * 末尾半截序列留给下一次读——但整段只剩半截（头文件末尾正好切在字符中间、后面不会再有字节）时照样吃掉，游标不卡死。
 */
export function headChars(
  bytes: Buffer,
  max: number,
  /** 这段之后不会再有字节接上（头文件已写满 / 命令已结束）：剩下的半截序列也吃掉。 */
  complete = false,
): { text: string; consumed: number } {
  let offset = 0;
  let count = 0;
  while (offset < bytes.length && count < max) {
    const lead = bytes[offset]!;
    const size = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (offset + size > bytes.length) {
      if (count > 0 || !complete) break;
      offset = bytes.length;
      count += 1;
      break;
    }
    offset += size;
    count += 1;
  }
  return { text: bytes.subarray(0, offset).toString("utf8"), consumed: offset };
}

/** 取末尾至多 `max` 个字符（开头的半截序列丢掉）。 */
export function tailChars(bytes: Buffer, max: number): string {
  let start = 0;
  while (start < bytes.length && start < 3 && (bytes[start]! & 0xc0) === 0x80) start += 1;
  const chars = Array.from(bytes.subarray(start).toString("utf8"));
  return chars.length <= max ? chars.join("") : chars.slice(chars.length - max).join("");
}
