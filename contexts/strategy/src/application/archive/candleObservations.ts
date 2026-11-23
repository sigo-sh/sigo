import { bucketStart } from "../../domain/archive/aggregation";
import { assetCtxMinuteStart } from "../../domain/archive/assetCtx";
import type { TimeRange } from "../../domain/archive/coverage";
import {
  MARKET_MINUTE_BUFFER_MS,
  type MarketMinuteSource,
  type MarketObservationCoverage,
} from "../../domain/archive/marketMinutes";
import { marketObservationValue } from "../../domain/calculators/observations/marketObservations";
import { compiledCandleReads } from "../../domain/script/compiledScript";
import {
  ASSET_CTX_FIELDS,
  candleReadKey,
  isFundingField,
  isMarketObservationField,
  observedCandleTime,
  type CandleColumn,
  type CandleColumns,
  type CandleRead,
} from "../../domain/signal/candleObservation";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import type { RunConfig } from "../../domain/value-objects/runConfig";
import {
  isMinuteTimeframe,
  TIMEFRAME_MS,
  type Timeframe,
} from "../../domain/value-objects/timeframe";
import type { MarketArchive } from "../ports";

export interface UnknownObservationMarket {
  readonly ok: false;
  readonly error: "unknown_market";
  readonly coin: string;
}

export async function unknownObservationMarket(
  archive: Pick<MarketArchive, "market">,
  compiled: string,
  knownCoin?: string,
): Promise<UnknownObservationMarket | null> {
  const coins = new Set(
    compiledCandleReads(compiled).flatMap(([, coin]) =>
      coin === null || coin === knownCoin ? [] : [coin],
    ),
  );
  const missing = (
    await Promise.all(
      [...coins].map(async (coin) => ((await archive.market(coin)) === null ? coin : null)),
    )
  ).find((coin) => coin !== null);
  return missing === undefined ? null : { ok: false, error: "unknown_market", coin: missing };
}
// 回测最多 4.8 MB 的观察点数值。预热的 5000 根与逐根推进天然低于这个上限。
const MAX_CANDLE_CELLS = 600_000;
const MAX_CANDLE_DECISIONS = 50_000;
// Workers 每次调用默认最多 10,000 个子请求；余量留给市场、资金费、月块及沙箱。
const MAX_MINUTE_CHUNKS = 8_000;
// 预热发生在交互式启动 / 恢复路径，额外的分钟行情读量单独设小上限。
const MAX_WARMUP_MARKET_CHUNKS = 192;

interface PlannedColumn {
  readonly key: string;
  readonly field: CandleRead[0];
  readonly from: number;
  readonly to: number;
  readonly stride: number;
}

interface CandleSource {
  readonly coin: string;
  readonly interval: Timeframe;
  readonly source: "candle" | "funding" | MarketMinuteSource;
  readonly columns: PlannedColumn[];
}

function planSources(
  config: Pick<RunConfig, "coin" | "interval">,
  reads: readonly CandleRead[],
  firstClose: number,
  lastClose: number,
) {
  const sources = new Map<string, CandleSource>();
  for (const read of reads) {
    const [field, coin = null, interval = null, barsAgo] = read;
    const market = coin ?? config.coin;
    const timeframe = interval ?? config.interval;
    const kind = isMarketObservationField(field)
      ? ASSET_CTX_FIELDS.some((candidate) => candidate === field)
        ? "assetCtx"
        : "predictedFunding"
      : isFundingField(field)
        ? "funding"
        : "candle";
    const key = `${market}:${timeframe}:${kind}`;
    const source = sources.get(key) ?? {
      coin: market,
      interval: timeframe,
      source: kind,
      columns: [],
    };
    source.columns.push({
      key: candleReadKey(read),
      field,
      from: observedCandleTime(firstClose, timeframe, barsAgo),
      to: observedCandleTime(lastClose, timeframe, barsAgo),
      stride: Math.max(TIMEFRAME_MS[config.interval], TIMEFRAME_MS[timeframe]),
    });
    sources.set(key, source);
  }
  return [...sources.values()];
}

function columnLength({ from, to, stride }: PlannedColumn): number {
  const elapsed = Math.max(0, to - from);
  return (elapsed - (elapsed % stride)) / stride + 1;
}

function hourCount(from: number, to: number): number {
  return (bucketStart(to - 1, "1h") - bucketStart(from, "1h")) / TIMEFRAME_MS["1h"] + 1;
}

function nextMonth(time: number): number {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

function sourceRanges(columns: readonly PlannedColumn[]): TimeRange[] {
  const ranges: TimeRange[] = [];
  for (const column of [...columns].sort((a, b) => a.from - b.from)) {
    const previous = ranges.at(-1);
    if (previous === undefined || column.from >= nextMonth(previous.to - 1)) {
      ranges.push({ from: column.from, to: column.to + 1 });
    } else {
      ranges[ranges.length - 1] = { from: previous.from, to: Math.max(previous.to, column.to + 1) };
    }
  }
  return ranges;
}

function sourcePages(columns: readonly PlannedColumn[]): TimeRange[] {
  const pages: TimeRange[] = [];
  for (const range of sourceRanges(columns)) {
    for (let start = range.from; start < range.to;) {
      const end = Math.min(nextMonth(start), range.to);
      pages.push({ from: start, to: end });
      start = end;
    }
  }
  return pages;
}

function alignedStart(column: PlannedColumn, range: TimeRange): number {
  const first = Math.max(range.from, column.from);
  const remainder = (first - column.from) % column.stride;
  return remainder === 0 ? first : first + column.stride - remainder;
}

interface LoadedColumn extends PlannedColumn {
  readonly values: Float64Array<ArrayBuffer>;
  availableThrough?: number;
}

async function projectFunding(
  archive: MarketArchive,
  source: CandleSource,
  columns: readonly LoadedColumn[],
  range: TimeRange,
): Promise<number | null> {
  const span = TIMEFRAME_MS[source.interval];
  const hour = TIMEFRAME_MS["1h"];
  const slice = await archive.funding(source.coin, range.from + span - hour, range.to + span);
  for (const column of columns) {
    let next = 0;
    for (
      let time = alignedStart(column, range);
      time <= column.to && time < range.to;
      time += column.stride
    ) {
      const index = (time - column.from) / column.stride;
      const cutoff = time + span;
      // 恰在整点收盘时仍取前一小时，连时间戳恰为整点的新行也留到下一根。
      const expected = bucketStart(cutoff - 1, "1h");
      const lastEligible = Math.min(cutoff, expected + hour - 1);
      while ((slice.rows[next]?.time ?? Infinity) <= lastEligible) next++;
      const row = slice.rows[next - 1];
      if (row === undefined || bucketStart(row.time, "1h") !== expected) continue;
      column.values[index] = Number(column.field === "fundingRate" ? row.rate : row.premium);
      column.availableThrough = row.time;
    }
  }
  return slice.revision;
}

function candleField(row: ArchiveCandle, field: CandleRead[0]): number {
  switch (field) {
    case "tradeCount":
      return row.n ?? Number.NaN;
    case "open":
    case "high":
    case "low":
    case "close":
    case "volume":
      return Number(row[field]);
    default:
      return Number.NaN;
  }
}

async function projectCandles(
  archive: MarketArchive,
  source: CandleSource,
  columns: readonly LoadedColumn[],
  range: TimeRange,
): Promise<number | null> {
  const slice = await archive.candles(source.coin, source.interval, range.from, range.to);
  for (const row of slice.rows) {
    for (const column of columns) {
      const delta = row.time - column.from;
      if (delta >= 0 && row.time <= column.to && delta % column.stride === 0) {
        column.values[delta / column.stride] = candleField(row, column.field);
        column.availableThrough = row.time;
      }
    }
  }
  return slice.revision;
}

type MarketSource = CandleSource & { readonly source: MarketMinuteSource };

function isMarketSource(source: CandleSource): source is MarketSource {
  return source.source === "assetCtx" || source.source === "predictedFunding";
}

interface MarketPage extends TimeRange {
  readonly minutes: ReadonlySet<number>;
}

interface MarketPlan {
  readonly source: MarketSource;
  readonly columns: readonly PlannedColumn[];
  readonly pages: readonly MarketPage[];
  readonly chunkCount: number;
}

function marketPlan(
  source: MarketSource,
  firstMinute: number,
  mode: ObservationLoadMode,
  bars: number,
): MarketPlan {
  const span = TIMEFRAME_MS[source.interval];
  const columns = source.columns.map((column) => ({
    ...column,
    from: Math.max(column.from, column.to - (bars - 1) * column.stride),
  }));
  // 回测按月释放投影的中间数据。预热读量有单独的小上限，可以合并所有回看偏移的读请求。
  const ranges =
    mode === "backtest"
      ? sourcePages(columns)
      : [
          {
            from: Math.min(...columns.map(({ from }) => from)),
            to: Math.max(...columns.map(({ to }) => to)) + 1,
          },
        ];
  const pages: MarketPage[] = [];
  let chunkCount = 0;
  for (const range of ranges) {
    const minutes = new Set<number>();
    for (const column of columns) {
      for (
        let time = alignedStart(column, range);
        time <= column.to && time < range.to;
        time += column.stride
      ) {
        const minute = time + span - TIMEFRAME_MS["1m"];
        if (minute < firstMinute) continue;
        minutes.add(minute);
        if (column.field === "openInterestChange" && minute - span >= firstMinute)
          minutes.add(minute - span);
      }
    }
    if (minutes.size === 0) continue;
    pages.push({ ...range, minutes });
    chunkCount += new Set([...minutes].map((minute) => bucketStart(minute, "1h"))).size;
  }
  return { source, columns, pages, chunkCount };
}

function totalChunks(plans: readonly MarketPlan[]): number {
  return plans.reduce((total, plan) => total + plan.chunkCount, 0);
}

function warmupPlans(plan: (bars: number) => MarketPlan[], barCount: number): MarketPlan[] {
  let plans = plan(barCount);
  if (totalChunks(plans) <= MAX_WARMUP_MARKET_CHUNKS) return plans;
  // 每次判断最多 16 个读取，含 OI 上一根也始终能保留最近一根。
  let low = 1;
  let high = barCount - 1;
  plans = plan(low);
  while (low < high) {
    const middle = low + ((high - low + 1) >> 1);
    const candidate = plan(middle);
    if (totalChunks(candidate) <= MAX_WARMUP_MARKET_CHUNKS) {
      low = middle;
      plans = candidate;
    } else {
      high = middle - 1;
    }
  }
  return plans;
}

async function projectMarketMinutes(
  archive: MarketArchive,
  source: MarketSource,
  columns: readonly LoadedColumn[],
  page: MarketPage,
): Promise<number | null> {
  const span = TIMEFRAME_MS[source.interval];
  const slice = await archive.marketMinutes(source.coin, source.source, page.minutes);
  const byMinute = new Map(slice.rows.map((row) => [assetCtxMinuteStart(row.sample[0]), row]));
  for (const column of columns) {
    if (!isMarketObservationField(column.field)) continue;
    for (
      let time = alignedStart(column, page);
      time <= column.to && time < page.to;
      time += column.stride
    ) {
      const minute = time + span - TIMEFRAME_MS["1m"];
      if (!page.minutes.has(minute)) continue;
      const row = byMinute.get(minute);
      if (row === undefined) continue;
      column.values[(time - column.from) / column.stride] = marketObservationValue(
        column.field,
        row,
        byMinute.get(minute - span),
      );
      column.availableThrough = row.sample[0];
    }
  }
  return slice.revision;
}

async function loadSource(
  archive: MarketArchive,
  source: CandleSource,
  plan: MarketPlan | undefined,
) {
  const columns: LoadedColumn[] = (plan?.columns ?? source.columns).map((column) => ({
    ...column,
    values: new Float64Array(columnLength(column)).fill(Number.NaN),
  }));
  let revision: number | null = null;
  if (plan !== undefined) {
    for (const page of plan.pages) {
      const current = await projectMarketMinutes(archive, plan.source, columns, page);
      if (current !== null) revision = Math.max(revision ?? 0, current);
    }
  } else {
    const project = source.source === "funding" ? projectFunding : projectCandles;
    for (const page of sourcePages(columns)) {
      const current = await project(archive, source, columns, page);
      if (current !== null) revision = Math.max(revision ?? 0, current);
    }
  }
  const result: [string, CandleColumn][] = columns.map(({ key, from, stride, values }) => [
    key,
    { from, stride, values },
  ]);
  return {
    columns: result,
    revision,
    available: columns.map(({ key, availableThrough }) => [key, availableThrough] as const),
  };
}

type ObservationLoadMode = "backtest" | "warmup" | "step";

export const CANDLE_DATA_LIMIT_MESSAGE =
  "Observation backtests support up to 50,000 decision bars and 600,000 projected values. Minute market observations can read up to 8,000 combined hourly chunks. Use a shorter range or fewer reads.";

export async function loadCandleObservations(
  archive: MarketArchive,
  config: Pick<RunConfig, "coin" | "interval">,
  reads: readonly CandleRead[],
  firstClose: number,
  lastClose: number,
  mode: ObservationLoadMode = "step",
): Promise<{
  readonly columns: CandleColumns;
  readonly revision: number | null;
  readonly availableThrough: ReadonlyMap<string, number | undefined>;
  readonly marketObservationCoverage: readonly MarketObservationCoverage[];
} | null> {
  const step = TIMEFRAME_MS[config.interval];
  const bars = (lastClose - firstClose) / step + 1;
  if (bars > MAX_CANDLE_DECISIONS) return null;
  const sources = planSources(config, reads, firstClose, lastClose);
  const cells = sources
    .flatMap(({ columns }) => columns)
    .reduce((count, column) => count + columnLength(column), 0);
  if (cells > MAX_CANDLE_CELLS) return null;
  const marketSources = sources.filter(isMarketSource);
  const coverage: MarketObservationCoverage[] =
    mode === "step"
      ? []
      : await Promise.all(
          marketSources.map(async ({ coin, source }) => ({
            coin,
            source,
            startedAt: await archive.marketMinuteStart(coin, source),
          })),
        );
  const plan = (count: number) =>
    marketSources.map((source, index) => {
      const startedAt = coverage[index]?.startedAt ?? null;
      const firstArchivedMinute = startedAt === null ? Infinity : assetCtxMinuteStart(startedAt);
      const firstMinute =
        mode === "step"
          ? 0
          : mode === "backtest"
            ? firstArchivedMinute
            : Math.min(firstArchivedMinute, lastClose - MARKET_MINUTE_BUFFER_MS);
      return marketPlan(source, firstMinute, mode, count);
    });
  const marketPlans =
    mode === "warmup" && marketSources.length > 0 ? warmupPlans(plan, bars) : plan(bars);
  if (mode === "backtest" && marketSources.length > 0) {
    let chunks = totalChunks(marketPlans);
    if (isMinuteTimeframe(config.interval)) chunks += hourCount(firstClose - step, lastClose);
    for (const source of sources) {
      if (source.source !== "candle" || !isMinuteTimeframe(source.interval)) continue;
      for (const page of sourcePages(source.columns)) chunks += hourCount(page.from, page.to);
    }
    if (chunks > MAX_MINUTE_CHUNKS) return null;
  }
  const plansBySource = new Map<CandleSource, MarketPlan>(
    marketPlans.map((item) => [item.source, item]),
  );
  const loaded = await Promise.all(
    sources.map((source) => loadSource(archive, source, plansBySource.get(source))),
  );
  const revisions = loaded.flatMap(({ revision }) => (revision === null ? [] : [revision]));
  return {
    columns: Object.fromEntries(loaded.flatMap(({ columns }) => columns)),
    availableThrough: new Map(loaded.flatMap(({ available }) => available)),
    marketObservationCoverage: mode === "backtest" ? coverage : [],
    revision: revisions.length === 0 ? null : Math.max(...revisions),
  };
}

/** 归档追加可沿用旧修订号，按实际载荷区分后来补进来的数据。 */
export async function candleObservationDigest(columns: CandleColumns): Promise<string> {
  const manifest = await Promise.all(
    Object.entries(columns).map(async ([key, column]) => [
      key,
      column.from,
      column.stride,
      Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", column.values)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
    ]),
  );
  return JSON.stringify(manifest);
}
