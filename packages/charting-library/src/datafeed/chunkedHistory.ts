/**
 * HL `candleSnapshot` 单次最多 5000 根；当 vendor 请求窗口超过该上限时，
 * 按时间切片成 ≤ HL_MAX_BARS 根 / 段并发拉取，再合并去重排序还给 TV。
 *
 * 设计点：
 * - chunk 数量 = ceil(spanMs / chunkMs)；chunkMs = HL_MAX_BARS * intervalMs
 * - 并发拉取（Promise.all）；任一段失败整体失败 → TV onError
 * - 合并按 bar.t 去重（HL 边界相邻段最多重叠 1 根）；排序升序
 * - 适用于 `firstDataRequest=false`（左拉历史）：TV 自身已传 [from, to)，本函数只服务窗口
 */
import {
  intervalToMs,
  type Candle,
  type CandleFeed,
  type CandleInterval,
} from "@sigla/shared-kernel";

const HL_MAX_BARS = 5000;

export interface ChunkedHistoryArgs {
  readonly feed: CandleFeed;
  readonly coin: string;
  readonly interval: CandleInterval;
  /** [startMs, endMs)，毫秒时间戳；同 TV PeriodParams.from/to * 1000 后传入。 */
  readonly startMs: number;
  readonly endMs: number;
}

export async function fetchChunkedHistory(
  args: ChunkedHistoryArgs,
): Promise<ReadonlyArray<Candle>> {
  const { feed, coin, interval, startMs, endMs } = args;
  if (endMs <= startMs) return [];

  const stepMs = intervalToMs(interval);
  const chunkMs = HL_MAX_BARS * stepMs;

  const ranges: Array<{ start: number; end: number }> = [];
  for (let s = startMs; s < endMs; s += chunkMs) {
    ranges.push({ start: s, end: Math.min(s + chunkMs, endMs) });
  }

  const results = await Promise.all(
    ranges.map((r) =>
      feed.getCandleSnapshot({
        coin,
        interval,
        startTime: r.start,
        endTime: r.end,
      }),
    ),
  );

  // 合并 + 按 t 去重（保留每段返回的同一 t 取后一个，HL 边界稳定）+ 升序排序
  const byT = new Map<number, Candle>();
  for (const seg of results) {
    for (const c of seg) byT.set(c.t, c);
  }
  return Array.from(byT.values()).sort((a, b) => a.t - b.t);
}
