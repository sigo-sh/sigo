import BigNumber from "bignumber.js";
import { inflateSync, strFromU8 } from "fflate";

export interface HlRawBookLevel {
  readonly px: string;
  readonly sz: string;
}

export interface HlRawBook {
  readonly coin: string;
  readonly time: number;
  readonly levels: readonly [ReadonlyArray<HlRawBookLevel>, ReadonlyArray<HlRawBookLevel>];
}

const MAX_COMPRESSED_BYTES = 256 * 1024;
const MAX_INFLATED_BYTES = 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("l2 未知 shape");
  return value;
}

function array(value: unknown): ReadonlyArray<unknown> {
  if (!Array.isArray(value)) throw new Error("l2 侧必须是数组");
  return value;
}

function sides(value: unknown): readonly [unknown, unknown] {
  const entries = array(value);
  if (entries.length !== 2) throw new Error("l2 必须恰好两侧");
  return [entries[0], entries[1]];
}

function canonical(value: unknown, positive = false): string {
  if (typeof value !== "string") throw new Error("l2 金融值必须是串");
  const parsed = new BigNumber(value);
  if (!parsed.isFinite() || (positive ? !parsed.gt(0) : !parsed.gte(0)))
    throw new Error("l2 非法金融值");
  return parsed.toFixed();
}

function time(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("l2 非法时间戳");
  return value;
}

function readSide(value: unknown): ReadonlyArray<HlRawBookLevel> {
  const entries = array(value).map((entry) => {
    const level = record(entry);
    return { px: canonical(level["px"], true), sz: canonical(level["sz"]) };
  });
  if (entries.length > 20) throw new Error("l2 超过20档");
  return entries;
}

function unwrap(raw: unknown): Record<string, unknown> {
  const frame = record(raw);
  if (Object.keys(frame).length !== 1) throw new Error("l2 未知 envelope");
  if ("s" in frame || "u" in frame) return frame;
  if (typeof frame["c"] !== "string" || frame["c"].length > Math.ceil(MAX_COMPRESSED_BYTES / 3) * 4)
    throw new Error("l2 非法压缩外壳");
  const encoded = atob(frame["c"]);
  if (encoded.length > MAX_COMPRESSED_BYTES) throw new Error("l2 压缩输入超限");
  const bytes = Uint8Array.from(encoded, (character) => character.charCodeAt(0));
  // fflate 指定 out 时禁止 resize；多给一字节 sentinel，超限前不分配巨型解压输出。
  const output = inflateSync(bytes, { out: new Uint8Array(MAX_INFLATED_BYTES + 1) });
  if (output.length > MAX_INFLATED_BYTES) throw new Error("l2 解压输出超限");
  const delta: unknown = JSON.parse(strFromU8(output));
  return { u: delta };
}

function updateSide(
  previous: ReadonlyArray<HlRawBookLevel>,
  updates: unknown,
  removals: unknown,
  side: 0 | 1,
): ReadonlyArray<HlRawBookLevel> {
  const removed = new Set<number>();
  for (const index of array(removals)) {
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= previous.length ||
      removed.has(index)
    )
      throw new Error("l2 删除索引越界或重复");
    removed.add(index);
  }
  const levels = new Map(
    previous.filter((_, index) => !removed.has(index)).map((level) => [level["px"], level]),
  );
  for (const value of array(updates)) {
    const level = record(value);
    const px = canonical(level["p"], true);
    levels.set(px, { px, sz: canonical(level["s"]) });
  }
  if (levels.size > 20) throw new Error("l2 超过20档");
  return [...levels.values()].sort((a, b) => {
    const order = new BigNumber(a.px).comparedTo(b.px);
    if (order === null) throw new Error("l2 非法排序价格");
    return side === 0 ? -order : order;
  });
}

/** 只归约协议价格档；市场/entity 解码由各 context 自己完成。 */
export class L2IncrementalBook {
  private previous: HlRawBook | undefined;

  private readonly coin: string;

  constructor(coin: string) {
    this.coin = coin;
  }

  reset(): void {
    this.previous = undefined;
  }

  accept(raw: unknown): HlRawBook | undefined {
    const frame = unwrap(raw);
    if ("s" in frame) {
      const snapshot = record(frame["s"]);
      if (typeof snapshot["coin"] !== "string") throw new Error("l2 缺少 coin");
      if (snapshot["coin"] !== this.coin) return undefined;
      const levels = sides(snapshot["levels"]);
      const timestamp = time(snapshot["time"]);
      if (this.previous !== undefined && timestamp < this.previous.time)
        throw new Error("l2 时间戳回退");
      const book: HlRawBook = {
        coin: this.coin,
        time: timestamp,
        levels: [readSide(levels[0]), readSide(levels[1])],
      };
      this.previous = book;
      return book;
    }
    const delta = record(frame["u"]);
    if (typeof delta["c"] !== "string") throw new Error("l2 缺少 coin");
    if (delta["c"] !== this.coin) return undefined;
    const previous = this.previous;
    if (previous === undefined) throw new Error("l2 增量前必须有快照");
    const timestamp = time(delta["t"]);
    if (timestamp < previous.time) throw new Error("l2 时间戳回退");
    if (delta["s"] !== undefined) canonical(delta["s"]); // 可选 spread，full 不带；绝不是价格 step。
    const updates = sides(delta["l"]);
    const removals = sides(delta["r"]);
    const book: HlRawBook = {
      coin: this.coin,
      time: timestamp,
      levels: [
        updateSide(previous.levels[0], updates[0], removals[0], 0),
        updateSide(previous.levels[1], updates[1], removals[1], 1),
      ],
    };
    this.previous = book;
    return book;
  }
}
