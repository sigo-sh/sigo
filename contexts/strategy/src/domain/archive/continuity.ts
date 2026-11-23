import type { ArchiveCandle, FundingRate } from "../value-objects/marketData";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";
import type { SeriesCursor, TimeRange } from "./coverage";
import { MINUTE_MS } from "./intrabarWatch";

// 补洞判定（spec §6「漏抓时靠 5000 根的回溯窗口自动补洞」）。
//
// 每次都从序列游标之后抓到「现在」，所以漏跑的轮次在下一轮自动补齐——只要缺口还在 HL 的回溯窗口里：`candleSnapshot`
// 只给最近 5000 根（15m ≈ 52 天，https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot）。
// 超出窗口的缺口补不回来：记一条缺口事件，`continuousSince` 跳到缺口之后；长周期落在缺口里的桶没法由 15m 聚合，
// 改抓 HL 原生同周期 K 线（1h 窗口 ≈ 208 天、4h ≈ 833 天、1d 全量）。HL 对没成交的时段照样出 K 线（`v = 0`），
// 正常序列没有洞，所以「抓回来的第一根晚于游标的下一根」就是缺口。资金费分页可拉全历史，不存在补不回来的缺口。

/** 抓 K 线的起点：游标之后那根；没有游标（回补）从 0 起，HL 给回溯窗口里的全部。 */
export function candleFetchStart(cursor: SeriesCursor | null, interval: Timeframe): number {
  return cursor === null ? 0 : cursor.last + TIMEFRAME_MS[interval];
}

/** 抓资金费的起点（`startTime` 含端点）。 */
export function fundingFetchStart(cursor: SeriesCursor | null): number {
  return cursor === null ? 0 : cursor.last + 1;
}

export interface AcceptedCandles {
  /** 可以追加的行：游标之后、已收盘，升序。 */
  readonly rows: readonly ArchiveCandle[];
  /** 追加后的游标；什么都没收到时原样返回。 */
  readonly cursor: SeriesCursor | null;
  /** 新发现的缺口（补不回来的）。 */
  readonly gaps: readonly TimeRange[];
}

/** 把一次抓回来的 K 线收成可写入的部分，并判定缺口。进行中的那根（HL 会一并返回）不收。 */
export function acceptCandles(input: {
  readonly cursor: SeriesCursor | null;
  readonly interval: Timeframe | "1m";
  readonly fetched: readonly ArchiveCandle[];
  readonly now: number;
}): AcceptedCandles {
  const { cursor, interval, now } = input;
  const step = interval === "1m" ? MINUTE_MS : TIMEFRAME_MS[interval];
  const after = cursor === null ? -1 : cursor.last;
  const rows = input.fetched
    .filter((candle) => candle.time > after && candle.time + step <= now)
    .sort((a, b) => a.time - b.time)
    .filter((candle, index, sorted) => index === 0 || sorted[index - 1]?.time !== candle.time);
  const [head] = rows;
  const tail = rows.at(-1);
  if (head === undefined || tail === undefined) return { rows, cursor, gaps: [] };
  const gaps: TimeRange[] = [];
  let continuousSince = cursor === null ? head.time : cursor.continuousSince;
  let expected = cursor === null ? head.time : cursor.last + step;
  for (const row of rows) {
    if (row.time !== expected) {
      gaps.push({ from: expected, to: row.time });
      continuousSince = row.time;
    }
    expected = row.time + step;
  }
  return {
    rows,
    cursor: { first: cursor?.first ?? head.time, last: tail.time, continuousSince },
    gaps,
  };
}

/** 资金费：只收游标之后的结算，升序去重。 */
export function acceptFunding(input: {
  readonly cursor: SeriesCursor | null;
  readonly fetched: readonly FundingRate[];
}): { readonly rows: readonly FundingRate[]; readonly cursor: SeriesCursor | null } {
  const after = input.cursor === null ? -1 : input.cursor.last;
  const rows = input.fetched
    .filter((rate) => rate.time > after)
    .sort((a, b) => a.time - b.time)
    .filter((rate, index, sorted) => index === 0 || sorted[index - 1]?.time !== rate.time);
  const [head] = rows;
  const tail = rows.at(-1);
  if (head === undefined || tail === undefined) return { rows, cursor: input.cursor };
  const first = input.cursor?.first ?? head.time;
  return { rows, cursor: { first, last: tail.time, continuousSince: first } };
}

/** 长周期的下一桶落在 15m 补不回来的缺口之前：只能抓 HL 原生同周期 K 线。 */
export function needsNativeFill(input: {
  readonly base: SeriesCursor;
  readonly aggregated: SeriesCursor;
  readonly interval: Timeframe;
}): boolean {
  return input.aggregated.last + TIMEFRAME_MS[input.interval] < input.base.continuousSince;
}
