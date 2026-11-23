import { z } from "zod";

import { MINUTE_MS } from "../domain/archive/intrabarWatch";
import { TIMEFRAME_MS, type ArchivedTimeframe } from "../domain/value-objects/timeframe";
import recordedBtc from "./fixtures/hl-BTC.json";
import recordedMeta from "./fixtures/hl-meta.json";
import recordedXten from "./fixtures/hl-XTEN.json";

// HL mainnet `/info` 的预录替身（SIGLA-1871）：contexts/strategy 的单测与 apps/strategy 的 workerd 集成测共用，测试不打真网。
//
// 录制：2026-11-01 02:30 UTC 经 `POST https://api.hyperliquid.xyz/info` 拉取一次（手动节流），只留当时已收盘的 K 线：
// - BTC：15m / 1h / 4h / 1d `candleSnapshot` 与 `fundingHistory`，2026-10-29 00:00 ~ 2026-11-01 02:00（跨月）；
// - XTEN：2026-10-27 06:30 上线至 2026-11-01 02:00（新币：首桶不齐、有零成交的 15m）；
// - `meta`：BTC / ETH / MATIC（已下架）/ XTEN 四条 universe（ETH 只有市场参数，没有行情）；`marginTables` 只留这几个币
//   引用到的分档表（55 / 56，2026-11-01 05:20 UTC 补录，SIGLA-1874）。
// 替身按 HL 文档的语义回放（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint）：
// `candleSnapshot` 回 `[startTime, endTime]` 内的 K 线、只给 `endTime` 前最近的 N 根（HL 是 5000）；`fundingHistory` 回
// `[startTime, endTime]` 内最早的一页（HL 是 500 条）。进行中的 K 线由调用方的 `endTime` 决定会不会回（同 HL）。

export const FAKE_HL_INFO_URL = "https://api.hyperliquid.xyz/info";

/** 预录数据的末端：此后没有行情（测试时钟别越过它，否则「新收盘」的 K 线永远不会来）。 */
export const RECORDED_HL_END = Date.UTC(2026, 10, 1, 2);

/**
 * 盘中检查的 1m 与 allMids 缺省替身（SIGLA-1878，workerd 集成测改不了替身对象，用这份固定行情）：任何币、任何时刻每分钟都是
 * `price`，只有 `dipAt` 那一分钟最低价跌到 `dipLow`；allMids 都回 `price`。单测可用 `setMinuteCandles` / `setMids` 换掉。
 */
export const FAKE_MINUTES = {
  price: "85000",
  dipAt: Date.UTC(2031, 2, 1, 5, 30),
  dipLow: "60000",
} as const;

interface MinuteRow {
  readonly time: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
}

/** 缺省的 1m：`[startTime, endTime]` 里的每一分钟（含进行中的那一分钟，同 HL），只到 `endTime` 前最近的 `limit` 根。 */
function defaultMinutes(startTime: number, endTime: number, limit: number): MinuteRow[] {
  const rows: MinuteRow[] = [];
  const end = Number.isFinite(endTime) ? endTime - (endTime % MINUTE_MS) : startTime;
  const start = Math.max(startTime, end - (limit - 1) * MINUTE_MS);
  const first = start % MINUTE_MS === 0 ? start : start - (start % MINUTE_MS) + MINUTE_MS;
  for (let time = first; time <= end; time += MINUTE_MS) {
    const { price } = FAKE_MINUTES;
    const low = time === FAKE_MINUTES.dipAt ? FAKE_MINUTES.dipLow : price;
    rows.push({ time, open: price, high: price, low, close: price, volume: "1" });
  }
  return rows;
}

const candleTuple = z.tuple([
  z.number(),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  z.number(),
]);
const RecordedMarketSchema = z.strictObject({
  coin: z.string(),
  "15m": z.array(candleTuple),
  "1h": z.array(candleTuple),
  "4h": z.array(candleTuple),
  "1d": z.array(candleTuple),
  /** `[time, fundingRate, premium]`。 */
  funding: z.array(z.tuple([z.number(), z.string(), z.string()])),
});

type RecordedMarket = z.infer<typeof RecordedMarketSchema>;

const RECORDED: ReadonlyMap<string, RecordedMarket> = new Map(
  [recordedBtc, recordedXten]
    .map((raw) => RecordedMarketSchema.parse(raw))
    .map((market) => [market.coin, market]),
);

/** 预录的 HL 原生 K 线（未经归档），供测试比对。 */
export function recordedCandles(coin: string, interval: ArchivedTimeframe) {
  return (RECORDED.get(coin)?.[interval] ?? []).map(
    ([time, open, high, low, close, volume, n]) => ({
      time,
      open,
      high,
      low,
      close,
      volume,
      n,
    }),
  );
}

export function recordedFunding(coin: string) {
  return (RECORDED.get(coin)?.funding ?? []).map(([time, rate, premium]) => ({
    time,
    rate,
    premium,
  }));
}

export interface FakeHyperliquidOptions {
  /** `meta` 里在交易的币（缺省：预录 universe 全部）。 */
  readonly listed?: readonly string[];
  /** `candleSnapshot` 回溯窗口（HL 是 5000 根）。 */
  readonly candleLimit?: number;
  /** `fundingHistory` 每页条数（HL 是 500）。 */
  readonly fundingPageSize?: number;
}

export interface FakeHlRequest {
  readonly type: string;
  readonly coin: string | null;
  readonly interval: string | null;
}

export class FakeHyperliquidInfo {
  listed: Set<string>;
  candleLimit: number;
  fundingPageSize: number;
  /** 打到替身的每个请求（断言请求次数 / 顺序用）。 */
  readonly requests: FakeHlRequest[] = [];
  private failures: number[] = [];
  private readonly minuteRows = new Map<string, readonly MinuteRow[]>();
  private mids: Readonly<Record<string, string>> | null = null;

  constructor(options: FakeHyperliquidOptions = {}) {
    this.listed = new Set(options.listed ?? recordedMeta.universe.map((asset) => asset.name));
    this.candleLimit = options.candleLimit ?? 5000;
    this.fundingPageSize = options.fundingPageSize ?? 500;
  }

  /** 某个币的 1m（升序，盘中检查用）；没设过的币回缺省行情（`FAKE_MINUTES`）。 */
  setMinuteCandles(coin: string, rows: readonly MinuteRow[]): void {
    this.minuteRows.set(coin, rows);
  }

  /** allMids 的答复；没设过回缺省行情（预录币都按 `FAKE_MINUTES.price`）。 */
  setMids(mids: Readonly<Record<string, string>>): void {
    this.mids = mids;
  }

  /** 接下来的请求依次以这些 HTTP 状态失败（429 / 500 …）。 */
  failNext(...statuses: number[]): void {
    this.failures.push(...statuses);
  }

  /** `/info` 请求体 → 响应体；失败抛带 `response` 的错误（形状同 SDK 的 `HttpRequestError`）。 */
  respond(payload: unknown): unknown {
    const body = (payload ?? {}) as {
      readonly type?: string;
      readonly coin?: string;
      readonly req?: { coin?: string; interval?: string; startTime?: number; endTime?: number };
      readonly startTime?: number;
      readonly endTime?: number;
    };
    const type = body.type ?? "?";
    this.requests.push({
      type,
      coin: body.coin ?? body.req?.coin ?? null,
      interval: body.req?.interval ?? null,
    });
    const failure = this.failures.shift();
    if (failure !== undefined) {
      throw Object.assign(new Error(`fake hyperliquid ${failure}`), {
        response: new Response(null, { status: failure }),
      });
    }
    switch (type) {
      case "meta":
        return {
          universe: recordedMeta.universe.map((asset) =>
            this.listed.has(asset.name) ? asset : { ...asset, isDelisted: true },
          ),
          marginTables: recordedMeta.marginTables,
          collateralToken: 0,
        };
      case "candleSnapshot":
        return this.candles(body.req ?? {});
      case "fundingHistory":
        return this.funding(body.coin ?? "", body.startTime ?? 0, body.endTime ?? Infinity);
      case "predictedFundings":
        return [
          [
            "BTC",
            [
              [
                "BinPerp",
                {
                  fundingRate: "-0.00001320",
                  nextFundingTime: 1793491200000,
                  fundingIntervalHours: 8,
                },
              ],
              ["HlPerp", { fundingRate: "0.0000125", nextFundingTime: 1793491200000 }],
              ["BybitPerp", null],
              ["FuturePerp", { fundingRate: "0", nextFundingTime: 1793491200000 }],
            ],
          ],
          ["XTEN", [["HlPerp", { fundingRate: "0.0001", nextFundingTime: 1793491200000 }]]],
        ];
      case "allMids":
        return (
          this.mids ??
          Object.fromEntries([...RECORDED.keys()].map((coin) => [coin, FAKE_MINUTES.price]))
        );
      default:
        throw Object.assign(new Error(`unrecorded info type ${type}`), {
          response: new Response(null, { status: 500 }),
        });
    }
  }

  /** SDK `InfoClient` 的传输层替身（`createInfoClientOver(config, () => fake.transport)`）。 */
  readonly transport = {
    isTestnet: false,
    request: <T>(_endpoint: "info", payload: unknown): Promise<T> => {
      try {
        // 走一遍 JSON，和真实 HTTP 一样不共享对象引用。
        return Promise.resolve(JSON.parse(JSON.stringify(this.respond(payload))) as T);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };

  /** miniflare `outboundService` 用：HL mainnet `/info` 回放，别的主机回 null。 */
  async handle(request: Request): Promise<Response | null> {
    if (request.url !== FAKE_HL_INFO_URL || request.method !== "POST") return null;
    try {
      return Response.json(this.respond(await request.json()));
    } catch (error) {
      const status = (error as { response?: Response }).response?.status ?? 500;
      return new Response(null, { status });
    }
  }

  private candles(req: { coin?: string; interval?: string; startTime?: number; endTime?: number }) {
    if (req.interval === "1m") return this.minuteCandles(req);
    const interval = req.interval as ArchivedTimeframe;
    const rows = RECORDED.get(req.coin ?? "")?.[interval] ?? [];
    const endTime = req.endTime ?? Infinity;
    const startTime = req.startTime ?? 0;
    const visible = rows.filter(([time]) => time <= endTime).slice(-this.candleLimit);
    return visible
      .filter(([time]) => time >= startTime)
      .map(([t, o, h, l, c, v, n]) => ({
        t,
        T: t + TIMEFRAME_MS[interval] - 1,
        s: req.coin,
        i: interval,
        o,
        c,
        h,
        l,
        v,
        n,
      }));
  }

  private minuteCandles(req: { coin?: string; startTime?: number; endTime?: number }) {
    const coin = req.coin ?? "";
    const startTime = req.startTime ?? 0;
    const endTime = req.endTime ?? Infinity;
    const rows = this.minuteRows.get(coin) ?? defaultMinutes(startTime, endTime, this.candleLimit);
    return rows
      .filter(({ time }) => time >= startTime && time <= endTime)
      .slice(-this.candleLimit)
      .map((row) => ({
        t: row.time,
        T: row.time + MINUTE_MS - 1,
        s: coin,
        i: "1m",
        o: row.open,
        c: row.close,
        h: row.high,
        l: row.low,
        v: row.volume,
        n: 1,
      }));
  }

  private funding(coin: string, startTime: number, endTime: number) {
    return (RECORDED.get(coin)?.funding ?? [])
      .filter(([time]) => time >= startTime && time <= endTime)
      .slice(0, this.fundingPageSize)
      .map(([time, fundingRate, premium]) => ({ coin, fundingRate, premium, time }));
  }
}

/** workerd 集成测的默认替身（全部预录币在交易、HL 默认上限）。 */
const defaultFake = new FakeHyperliquidInfo();

export function handleFakeHyperliquidRequest(request: Request): Promise<Response | null> {
  return defaultFake.handle(request);
}
