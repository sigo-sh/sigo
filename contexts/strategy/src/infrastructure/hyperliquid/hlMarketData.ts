import { z } from "zod";

import { buildMarginTiers, type HlMarginTables } from "@sigla/perps/server";

import { HlRequestError, type HlMarketDataPort } from "../../application/archive/ports";
import { singleMarginTier, type ArchiveCandle } from "../../domain/value-objects/marketData";
import { isDecimalString } from "../../domain/value-objects/runConfig";
import type { Timeframe } from "../../domain/value-objects/timeframe";
import { PredictedFundingChunkSchema, PredictedFundingVenuesSchema } from "../archive/chunkFormat";

// HL `/info` 行情读的 ACL（spec §6，只读 mainnet 主 DEX perp）：把 SDK InfoClient 的 wire 形状解成归档用的行。
// 请求由 kernel 的 InfoClient 发（`@sigla/shared-kernel/server` 的 `createInfoClient`，apps/strategy 装配），这里不碰网络。
// - `meta`：主 DEX（`dex` 缺省 = 第一个 perp dex）的 universe；`isDelisted: true` 的币已下架，不采。保证金分档按
//   `marginTableId` 查 `marginTables`（解法与 App 同一份，`@sigla/perps/server` 的 `buildMarginTiers`）；查不到按单档。
// - `candleSnapshot`：`t` = 开盘时刻，`o/h/l/c/v` 保留十进制原文，`n` = 成交笔数；只给最近 5000 根。
// - `fundingHistory`：`time` = 结算时刻（带几毫秒抖动），`fundingRate` 与 `premium` 保留十进制原文；一页最多 500 条。
// - 盘中检查（SIGLA-1878）：`candleSnapshot` 周期 1m（同上，只给最近 5000 根）；`allMids` 回币名 → 中间价（十进制字符串；
//   不带 `dex` = 第一个 perp dex，现货的中间价也在里面，按币名取）。
//   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-mids-for-all-coins
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot

const PredictedFundingWireSchema = z
  .array(z.tuple([PredictedFundingChunkSchema.shape.coin, PredictedFundingVenuesSchema]))
  .min(1)
  .refine((rows) => new Set(rows.map(([coin]) => coin)).size === rows.length);

/** SDK `InfoClient` 用到的那几个方法（结构化子集，测试可直接给替身）。 */
export interface HlInfoReader {
  meta(): Promise<{
    readonly universe: readonly {
      readonly name: string;
      readonly szDecimals: number;
      readonly maxLeverage: number;
      readonly marginTableId: number;
      readonly isDelisted?: boolean;
    }[];
    readonly marginTables: HlMarginTables;
  }>;
  candleSnapshot(params: {
    coin: string;
    interval: Timeframe | "1m";
    startTime: number;
    endTime: number;
  }): Promise<
    readonly {
      readonly t: number;
      readonly o: string;
      readonly h: string;
      readonly l: string;
      readonly c: string;
      readonly v: string;
      readonly n: number;
    }[]
  >;
  fundingHistory(params: { coin: string; startTime: number; endTime: number }): Promise<
    readonly {
      readonly time: number;
      readonly fundingRate: string;
      readonly premium: string;
    }[]
  >;
  allMids(): Promise<Readonly<Record<string, string>>>;
  predictedFundings(): Promise<unknown>;
}

/** SDK 的传输层错误把原生 `Response` 挂在 `response` 上（429 / 5xx）；拿不到就是没有响应。 */
function statusOf(error: unknown): number {
  if (typeof error !== "object" || error === null || !("response" in error)) return 0;
  const response = error.response;
  if (typeof response !== "object" || response === null || !("status" in response)) return 0;
  return typeof response.status === "number" ? response.status : 0;
}

async function guarded<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    throw new HlRequestError(statusOf(error), { cause: error });
  }
}

/** HL K 线行（REST `candleSnapshot` 与 WS `candle` 推送同一组字段）→ 归档的行：价与量原样保留字符串。 */
export function archiveCandle(row: {
  readonly t: number;
  readonly o: string;
  readonly h: string;
  readonly l: string;
  readonly c: string;
  readonly v: string;
  readonly n?: number;
}): ArchiveCandle {
  const n = row.n;
  return {
    time: row.t,
    open: row.o,
    high: row.h,
    low: row.l,
    close: row.c,
    volume: row.v,
    ...(n !== undefined && Number.isSafeInteger(n) && n >= 0 ? { n } : {}),
  };
}

export function createHlMarketData(info: HlInfoReader): HlMarketDataPort {
  return {
    async perpMarkets() {
      const meta = await guarded(() => info.meta());
      return meta.universe.map((asset) => {
        if (asset.isDelisted === true) return null;
        const tiers = buildMarginTiers({
          marginTableId: asset.marginTableId,
          marginTables: meta.marginTables,
        });
        return {
          coin: asset.name,
          szDecimals: asset.szDecimals,
          maxLeverage: asset.maxLeverage,
          marginTiers:
            tiers === undefined
              ? singleMarginTier(asset.maxLeverage)
              : tiers.map((tier) => ({
                  lowerBound: tier.lowerBound.toFixed(),
                  maxLeverage: tier.maxLeverage,
                })),
        };
      });
    },

    async candles(coin, interval, startTime, endTime) {
      const rows = await guarded(() => info.candleSnapshot({ coin, interval, startTime, endTime }));
      return rows.map(archiveCandle);
    },

    async minuteCandles(coin, startTime, endTime) {
      const rows = await guarded(() =>
        info.candleSnapshot({ coin, interval: "1m", startTime, endTime }),
      );
      return rows.map(archiveCandle);
    },

    allMids() {
      return guarded(() => info.allMids());
    },

    async predictedFundings() {
      // 主 DEX 的快照无历史接口。现网的跨所列表里可能有 null 和 fundingIntervalHours。
      // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-predicted-funding-rates-for-different-venues
      return PredictedFundingWireSchema.parse(await guarded(() => info.predictedFundings()));
    },

    async funding(coin, startTime, endTime) {
      const rows = await guarded(() => info.fundingHistory({ coin, startTime, endTime }));
      return rows.map(({ time, fundingRate, premium }) => ({
        time,
        rate: fundingRate,
        ...(typeof premium === "string" && isDecimalString(premium.replace(/^-/, ""))
          ? { premium }
          : {}),
      }));
    },
  };
}
