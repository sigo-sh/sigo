import { assetCtxMinuteStart } from "../../domain/archive/assetCtx";
import { backtestableRange, type BacktestableRange } from "../../domain/archive/coverage";
import { MARKET_MINUTE_BUFFER_MS } from "../../domain/archive/marketMinutes";
import { minuteBars, minuteSpanOf } from "../../domain/archive/minuteBars";
import { missingBarsSettled } from "../../domain/deployment/schedule";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import {
  isMinuteTimeframe,
  TIMEFRAME_MS,
  type Timeframe,
} from "../../domain/value-objects/timeframe";
import type { ArchiveCoverageReader } from "../archive/ports";
import type { MarketArchive, RecentMarketMinutes, RecentMinutesPort } from "../ports";

// 部署读 K 线（SIG-206）：1m / 5m 的归档按 UTC 小时封存（SIG-193），正在走的那一小时还在采集 DO 的缓冲里。部署要在收盘后
// 几秒推进，所以已写进归档的部分读归档，之后的接上采集 DO 给的近期 1m（`RecentMinutesPort`）；5m 由合起来的 1m 聚合。
// 其余周期原样读归档。回测只读归档（可复现），不接近期 1m。
// 尾巴必须一分钟一分钟接上（从归档末端起；归档还没有这个币的 1m 时从部署要的下一根起）：遇到断档先截住等补上，缺的分钟等满
// `MISSING_BARS_GRACE_MS` 才跨过去——跨过去的根由推进那一步记 `bars_missing`，不悄悄跳根。

export interface DeploymentBars {
  /** 这个币这个周期可推进到哪（含近期 1m）；没有数据 → null。 */
  readonly range: BacktestableRange | null;
  /** 开盘在 `[from, to)` 内、已收盘的 K 线（升序）。 */
  candles(from: number, to: number): Promise<readonly ArchiveCandle[]>;
}

function mergeMinutes(
  archived: readonly ArchiveCandle[],
  recent: readonly ArchiveCandle[],
): ArchiveCandle[] {
  const byTime = new Map(recent.map((row) => [row.time, row]));
  // 同一分钟两边都有时以归档为准（更正过的修订）。
  for (const row of archived) byTime.set(row.time, row);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** 部署读 K 线的来源（`DeploymentDeps` 的一部分）。 */
export interface DeploymentBarSources {
  readonly archive: MarketArchive;
  readonly coverage: ArchiveCoverageReader;
  readonly recentMinutes?: RecentMinutesPort;
  readonly recentMarketMinutes?: RecentMarketMinutes;
  readonly now: () => number;
}

/** 近期 1m 从 `start` 起一分钟一分钟接：断档没等够就截在断档前，等够了就跨过去接着接。 */
function connectedTail(
  rows: readonly ArchiveCandle[],
  start: number | null,
  now: number,
): ArchiveCandle[] {
  const tail: ArchiveCandle[] = [];
  let expected = start ?? rows[0]?.time ?? 0;
  for (const row of rows) {
    if (row.time < expected) continue;
    if (row.time > expected && !missingBarsSettled(row.time, now)) break;
    tail.push(row);
    expected = row.time + TIMEFRAME_MS["1m"];
  }
  return tail;
}

export async function deploymentBars(
  deps: DeploymentBarSources,
  coin: string,
  interval: Timeframe,
  /** 部署要推进的下一根开盘（游标 + 一根）：归档还没有这个币的 1m 时尾巴从它接起。预热不给。 */
  next?: number,
): Promise<DeploymentBars> {
  const coverage = await deps.coverage.market(coin);
  if (!isMinuteTimeframe(interval) || deps.recentMinutes === undefined) {
    return {
      range: backtestableRange(coverage, interval),
      candles: async (from, to) => (await deps.archive.candles(coin, interval, from, to)).rows,
    };
  }
  const archived = coverage?.candles["1m"] ?? null;
  const start = archived?.to ?? next ?? null;
  const recent = connectedTail(
    await deps.recentMinutes.recentMinutes(coin, start ?? 0),
    start,
    deps.now(),
  );
  const first = recent[0];
  const last = recent.at(-1);
  const minutes =
    first === undefined || last === undefined
      ? archived
      : { from: archived?.from ?? first.time, to: last.time + TIMEFRAME_MS["1m"] };
  const merged = {
    coin,
    candles: { ...coverage?.candles, ...(minutes === null ? {} : { "1m": minutes }) },
    funding: coverage?.funding ?? null,
  };
  return {
    range: backtestableRange(minutes === null ? coverage : merged, interval),
    async candles(from, to) {
      const span = minuteSpanOf(interval, from, to);
      // 整段都在归档末端之后（推进时的常态）就不读归档了。
      const fromArchive =
        archived !== null && span.from < archived.to
          ? (await deps.archive.candles(coin, "1m", span.from, span.to)).rows
          : [];
      const tail = recent.filter((row) => row.time >= span.from && row.time < span.to);
      return minuteBars(mergeMinutes(fromArchive, tail), interval, from, to);
    },
  };
}

/**
 * 部署读观察点 K 线用的归档（SIG-206 × SIG-200）：没指定周期的观察点跟着部署走 1m / 5m，这时和部署本身一样接上采集 DO 的
 * 近期 1m——只读归档的话，正在走的那一小时还没封存，观察点会一直缺。其余周期原样读归档。
 */
export function deploymentArchive(deps: DeploymentBarSources): MarketArchive {
  const { archive } = deps;
  return {
    ...archive,
    async marketMinutes(coin, source, minutes) {
      const recent = deps.recentMarketMinutes;
      const oldest = assetCtxMinuteStart(deps.now()) - MARKET_MINUTE_BUFFER_MS;
      const wanted = [...minutes].filter((minute) => minute >= oldest);
      if (recent === undefined || wanted.length === 0)
        return archive.marketMinutes(coin, source, minutes);
      // 先读缓冲，再读 R2。封存在两次读取之间完成也不会漏掉该分钟。
      const tail = await recent(
        coin,
        source,
        Math.min(...wanted),
        Math.max(...wanted) + TIMEFRAME_MS["1m"],
      );
      const stored = await archive.marketMinutes(coin, source, minutes);
      const rows = new Map<number, (typeof tail)[number]>();
      for (const row of tail) {
        const minute = assetCtxMinuteStart(row.sample[0]);
        if (minutes.has(minute) && row.sample[0] >= (rows.get(minute)?.sample[0] ?? -1))
          rows.set(minute, row);
      }
      for (const row of stored.rows) rows.set(assetCtxMinuteStart(row.sample[0]), row);
      return { ...stored, rows: [...rows.values()] };
    },
    async candles(coin, interval, from, to, options) {
      if (!isMinuteTimeframe(interval) || deps.recentMinutes === undefined) {
        return archive.candles(coin, interval, from, to, options);
      }
      const bars = await deploymentBars(deps, coin, interval);
      return { rows: await bars.candles(from, to), revision: null };
    },
  };
}
