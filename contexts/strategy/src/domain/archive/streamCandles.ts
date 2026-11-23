import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";
import { bucketStart } from "./aggregation";
import { CLOSE_SETTLE_MS } from "./collectionJobs";
import type { SeriesCursor } from "./coverage";
import { MINUTE_MS } from "./intrabarWatch";

export type CandleStreamInterval = "1m" | "15m";
type ArchiveInterval = Timeframe | "1m";

function intervalMs(interval: ArchiveInterval): number {
  return interval === "1m" ? MINUTE_MS : TIMEFRAME_MS[interval];
}

// 15m 由行情流采集（SIGLA-2268，spec §6）：采集 DO 常驻一条 HL WebSocket，按币订阅 `candle`，每根记下最后一次推送。
// 实测（2026-11-12 mainnet，FINDINGS 见 docs/spikes/strategy-ws-candles/）：
// - 每次推送是一根 K 线对象（文档写 `Candle[]` 与 `Candle` 两种，实测是对象），收盘后最后一次推送与 `candleSnapshot` 逐字段一致；
// - 没成交的时段 WS 不推；REST 等后面有了成交才补出那根，值是前收平推、量 "0.0"（569 根全部如此）。
// 所以：订阅确认早于这根开盘、之后一直连着，这根的收盘值就是最后一次推送；没推过的根要等后面有了推送（含正在走的那根）才按
// 前收平推补——同 REST「下一笔成交时才生成」，尾部没成交的根先不收、游标停住，每日对账不会把它当成 HL 没有的根。覆盖不了回
// null，调用方改走 REST（断线重连、刚上线、新币，以及停住太久要核对的）。

/** 行情流里某币某周期的样子。 */
export interface StreamedBars {
  /** 这条订阅确认（HL 回 `subscriptionResponse`）以来一直连着的起点；没连着为 null。 */
  readonly liveSince: number | null;
  /** 按开盘时刻：每根收到的最后一次推送。 */
  readonly bars: ReadonlyMap<number, ArchiveCandle>;
}

/** HL 对没成交的时段出的成交量原文（REST 回的是 "0.0"，补出来的根照写，归档逐字节一致）。 */
const EMPTY_BAR_VOLUME = "0.0";

/**
 * 最后一次推送之后最多停住几根已收盘的：再多就改用 REST 核对一次（真没成交 REST 也没有，照样停住；订阅静默坏掉则由 REST 补上）。
 */
const MAX_PENDING_BARS = 2;

/** 订阅确认早于游标之后那根的开盘：这个序列接下来的根都在流里。 */
export function streamCovers(
  cursor: SeriesCursor | null,
  interval: ArchiveInterval,
  liveSince: number | null,
): boolean {
  return cursor !== null && liveSince !== null && liveSince <= cursor.last + intervalMs(interval);
}

function latestPushOf(stream: StreamedBars): number {
  return Math.max(-Infinity, ...stream.bars.keys());
}

/** 游标之后、收盘已过 {@link CLOSE_SETTLE_MS} 的各根开盘时刻（升序）。 */
function closedSince(from: number, step: number, now: number): number[] {
  const times: number[] = [];
  for (let time = from; time + step + CLOSE_SETTLE_MS <= now; time += step) times.push(time);
  return times;
}

/**
 * 流能接手这个序列此刻的采集：覆盖得了，且最后一次推送之后停住的已收盘根不超过 {@link MAX_PENDING_BARS}（再多就改用 REST
 * 核对一次：真没成交 REST 也没有，照样停住；订阅静默坏掉则由 REST 补上）。采集的预算预估与执行共用这一个判定。
 */
export function streamServes(input: {
  readonly cursor: SeriesCursor | null;
  readonly interval: ArchiveInterval;
  readonly stream: StreamedBars | null;
  readonly now: number;
}): boolean {
  const { cursor, stream } = input;
  if (cursor === null || stream === null || !streamCovers(cursor, input.interval, stream.liveSince))
    return false;
  const step = intervalMs(input.interval);
  const latestPush = latestPushOf(stream);
  const pending = closedSince(cursor.last + step, step, input.now).filter(
    (time) => time > latestPush,
  );
  return pending.length <= MAX_PENDING_BARS;
}

/**
 * 游标之后、收盘已过 {@link CLOSE_SETTLE_MS}、且已经「生成」了的根（升序）：推送过的照取；没推送过的，后面有推送才按前收补。
 * 流接手不了（{@link streamServes}）或读不到游标那根的收盘价，回 null。
 */
export function closedBarsFromStream(input: {
  readonly cursor: SeriesCursor | null;
  readonly interval: ArchiveInterval;
  readonly stream: StreamedBars | null;
  /** 游标那根（归档里最后一根）的收盘价。 */
  readonly lastClose: string | null;
  readonly now: number;
}): readonly ArchiveCandle[] | null {
  const { cursor, stream, lastClose } = input;
  if (cursor === null || stream === null || lastClose === null || !streamServes(input)) return null;
  const step = intervalMs(input.interval);
  const latestPush = latestPushOf(stream);
  const rows: ArchiveCandle[] = [];
  let previousClose = lastClose;
  for (const time of closedSince(cursor.last + step, step, input.now)) {
    if (time > latestPush) break;
    const row = stream.bars.get(time) ?? {
      time,
      open: previousClose,
      high: previousClose,
      low: previousClose,
      close: previousClose,
      volume: EMPTY_BAR_VOLUME,
      n: 0,
    };
    rows.push(row);
    previousClose = row.close;
  }
  return rows;
}

/**
 * 流稳定：订阅确认早于上一根 15m 的开盘，上一根整根都在流里。刚连上 / 重连后的第一根要回退 REST，这段时间 15m 采集照旧用满
 * REST 份额，稳定之后才让出来（`weightShares`）。
 */
export function streamSteady(liveSince: number | null, now: number): boolean {
  const step = TIMEFRAME_MS["15m"];
  return liveSince !== null && liveSince <= bucketStart(now, "15m") - step;
}
