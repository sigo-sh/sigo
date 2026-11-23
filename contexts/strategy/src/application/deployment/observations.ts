import { ARCHIVE_RETRY_MS, missingBarsSettled } from "../../domain/deployment/schedule";
import { compiledCandleReads } from "../../domain/script/compiledScript";
import {
  candleReadKey,
  type CandleColumns,
  type CandleRead,
} from "../../domain/signal/candleObservation";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import type { RunConfig } from "../../domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { loadCandleObservations } from "../archive/candleObservations";
import type { ArchiveCoverageReader } from "../archive/ports";
import type { MarketArchive, StrategyRepository } from "../ports";

const CANDLE_WAIT_MS = 120_000;

export function versionCandleReads(repository: StrategyRepository, versionId: string) {
  const [version] = repository.getExecutableVersions([versionId]);
  return version === undefined ? [] : compiledCandleReads(version.compiled);
}

export async function coveredCandleReads(
  coverage: ArchiveCoverageReader,
  coin: string,
  reads: readonly CandleRead[],
): Promise<readonly CandleRead[]> {
  const references = new Set(
    reads.flatMap(([, reference]) => (reference === null || reference === coin ? [] : [reference])),
  );
  const unavailable = new Set(
    await Promise.all(
      [...references].map(async (reference) => {
        const market = await coverage.market(reference, { includeInactive: true });
        return market === null || market.active === false ? reference : null;
      }),
    ),
  );
  return reads.filter(([, reference]) => reference === null || !unavailable.has(reference));
}

export async function stepObservations(
  archive: MarketArchive,
  config: RunConfig,
  reads: readonly CandleRead[],
  closedAt: number,
  now: number,
): Promise<{ readonly candleColumns?: CandleColumns } | { readonly retryAt: number }> {
  if (reads.length === 0) return {};
  const loaded = await loadCandleObservations(archive, config, reads, closedAt, closedAt);
  if (loaded === null) throw new Error("single step observation input exceeds the backtest limit");
  const candleColumns = loaded.columns;
  let retryAt: number | null = null;
  for (const read of reads) {
    const key = candleReadKey(read);
    const column = candleColumns[key]!;
    const observedClose = column.from + TIMEFRAME_MS[read[2] ?? config.interval];
    // 已找到应属行时直接推进，行内可选字段照常为未知。
    if (loaded.availableThrough.get(key) !== undefined) continue;
    // 旧缺口不会在之后的判断里重新等待。
    const deadline = observedClose + CANDLE_WAIT_MS;
    if (now < deadline) retryAt = Math.min(retryAt ?? Infinity, now + ARCHIVE_RETRY_MS, deadline);
  }
  return retryAt === null ? { candleColumns } : { retryAt };
}

/** 备好的一根：K 线、观察点数值，以及这根之前跨过的缺口（`[missingFrom, candle.time)`，SIG-206）。 */
export interface ObservationBar {
  readonly candle: ArchiveCandle;
  readonly candleColumns?: CandleColumns;
  readonly missingFrom?: number;
}

/**
 * 先备好能连续推进的根，等行情的 alarm 不必读取真实账户。接不上上一根时先等；缺的根等够了（`MISSING_BARS_GRACE_MS`，SIG-206）
 * 就带上 `missingFrom` 跨过去，由推进那一步记 `bars_missing`，不无限卡住。
 */
export async function readyObservationBars(
  archive: MarketArchive,
  config: RunConfig,
  reads: readonly CandleRead[],
  candles: readonly ArchiveCandle[],
  firstOpen: number,
  now: number,
) {
  const bars: ObservationBar[] = [];
  const step = TIMEFRAME_MS[config.interval];
  let expected = firstOpen;
  for (const candle of candles) {
    const gap = candle.time !== expected;
    if (gap && (candle.time < expected || !missingBarsSettled(candle.time, now)))
      return { bars, retryAt: now + ARCHIVE_RETRY_MS, waitingForCandle: true };
    const observations =
      reads.length > 0
        ? await stepObservations(archive, config, reads, candle.time + step, now)
        : {};
    if ("retryAt" in observations) return { bars, retryAt: observations.retryAt };
    bars.push({ candle, ...observations, ...(gap ? { missingFrom: expected } : {}) });
    expected = candle.time + step;
  }
  return { bars, retryAt: null };
}
