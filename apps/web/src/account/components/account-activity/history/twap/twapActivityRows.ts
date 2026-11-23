/**
 * TWAP 三子表的行视图模型：注入的 perps / spot TWAP 读模型 join 市场目录 → 展示串 + 筛选身份。
 *
 * 筛选身份（Type / Side / Market）沿用账户活动行的 canonical key（`perp:BTC` / `spot:PURR/USDC`），
 * Market 的 `Active` 与其它表共用同一个当前市场 key；筛选谓词本身在 `@sigla/portfolio` 的
 * `projectAccountTwap`。perps 侧查不到市场的行整条丢弃（与原三子表一致）。
 *
 * 行带上来源实体（`twap` / `fill`）：表头排序按原始数值（BigNumber）排，不按展示串
 * （`@sigla/portfolio` 的 `useSortedTwap*Rows`）。
 *
 * 展示对齐官方（FINDINGS「TWAP」「展示约定」）：perps 的 Market 只印 coin（SIGLA-992）；
 * 价格保留官方尾零（`2,433.0`），缺值 `--`；
 * Trigger Price / Max/Min Price 取 perps 读模型的触发价 / 止价（spot 读模型不发布，印 `--`）；
 * History 的 Total Runtime 印 `HH:MM:SS`，已结束的单取实际运行时长。
 */
import type BigNumber from "bignumber.js";

import type { Fill, PerpMarket, TwapOrder } from "@sigla/perps";
import type { AccountActivityRowIdentity } from "@sigla/portfolio";
import { indexSpotMarketsByCoin, twapHistoryRuntimeSeconds } from "@sigla/portfolio/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import type { SpotMarket, SpotTwapFill, SpotTwapOrder } from "@sigla/spot";

import type { AccountActivityTwapData } from "../../accountActivityData";
import { MISSING_ACCOUNT_ACTIVITY_VALUE as MISSING } from "../../panel/accountActivityTableFormatting";
import { formatElapsedHms } from "../twapTime";

interface TwapRowBase extends AccountActivityRowIdentity {
  readonly key: string;
  readonly marketName: string;
  readonly baseLabel: string;
  readonly isBuy: boolean;
}

export type TwapActiveRow = TwapRowBase & {
  readonly twapId: number;
  readonly size: string;
  readonly executedSize: string;
  readonly averagePrice: string;
  readonly startTime: number;
  readonly totalMinutes: number;
  readonly triggerPrice: string;
  readonly maxMinPrice: string;
  readonly reduceOnly: boolean;
} & (
    | {
        readonly kind: "perp";
        readonly type: "perps";
        readonly perpMarket: PerpMarket;
        readonly twap: TwapOrder;
      }
    | {
        readonly kind: "spot";
        readonly type: "spot";
        readonly spotMarket: SpotMarket | undefined;
        readonly twap: SpotTwapOrder;
      }
  );

export type TwapHistoryRow = TwapRowBase & {
  readonly timestamp: number;
  readonly size: string;
  readonly executedSize: string;
  readonly averagePrice: string;
  /** 官方 `HH:MM:SS`：已结束取实际运行时长，否则取设定总时长。 */
  readonly totalRuntime: string;
  readonly triggerPrice: string;
  readonly maxMinPrice: string;
  readonly reduceOnly: boolean;
  readonly randomize: boolean;
  readonly status: string;
  readonly statusLabel: string;
  readonly errorDescription?: string;
} & (
    | { readonly type: "perps"; readonly twap: TwapOrder }
    | { readonly type: "spot"; readonly twap: SpotTwapOrder }
  );

export type TwapFillRow = TwapRowBase & {
  readonly timestamp: number;
  readonly direction?: string;
  readonly price: string;
  readonly size: string;
  readonly tradeValue: string;
  readonly quoteLabel: string;
  readonly fee: string;
  readonly feeLabel: string;
  readonly closedPnl: string;
  readonly pnlIsNegative: boolean;
} & (
    | { readonly type: "perps"; readonly fill: Fill }
    | { readonly type: "spot"; readonly fill: SpotTwapFill }
  );

export interface TwapActivityRows {
  readonly active: ReadonlyArray<TwapActiveRow>;
  readonly history: ReadonlyArray<TwapHistoryRow>;
  readonly fills: ReadonlyArray<TwapFillRow>;
}

export interface TwapRowContext {
  readonly perpByCoin: ReadonlyMap<string, PerpMarket>;
  readonly spotMarkets: ReadonlyArray<SpotMarket>;
}

/** History / Fill History 各至多展示 100 条（与原子表一致）。 */
const MAX_ROWS = 100;

function perpIdentity(
  market: PerpMarket,
  side: "buy" | "sell",
): AccountActivityRowIdentity & { readonly type: "perps" } {
  return {
    type: "perps",
    side,
    marketKey: `perp:${market.coin}`,
    marketLabel: market.displayName,
    marketFilterLabel: market.filterLabel,
  };
}

function spotIdentity(
  coin: string,
  market: SpotMarket | undefined,
  side: "buy" | "sell",
): AccountActivityRowIdentity & { readonly type: "spot" } {
  return {
    type: "spot",
    side,
    marketKey: `spot:${market?.wsCoin ?? coin}`,
    marketLabel: market?.displayName ?? coin,
    marketFilterLabel: market?.baseDisplayName ?? coin,
  };
}

/** 官方价格格式（保留尾零，参考价取价格自身）；无值印缺值。 */
function perpPrice(market: PerpMarket, price: BigNumber | undefined): string {
  return price ? market.formatOfficialPriceFormattedForDisplay(price, price) : MISSING;
}

/** 同 {@link perpPrice}；spot 市场元数据短暂缺失时退到原始数值。 */
function spotPrice(market: SpotMarket | undefined, price: BigNumber | undefined): string {
  if (!price) return MISSING;
  return market?.formatOfficialPriceFormattedForDisplay(price, price) ?? price.toFixed();
}

function newestFirst<T extends { readonly timestamp: number }>(rows: T[]): ReadonlyArray<T> {
  return rows.sort((left, right) => right.timestamp - left.timestamp).slice(0, MAX_ROWS);
}

export function buildTwapActivityRows(
  data: AccountActivityTwapData,
  context: TwapRowContext,
): TwapActivityRows {
  const { perpByCoin } = context;
  const spotByCoin = indexSpotMarketsByCoin(context.spotMarkets);
  // Total Runtime 秒数（内核公式，与 `data.history.*` 逐项对齐）。
  const perpRuntimes = data.history.perp.map(twapHistoryRuntimeSeconds);
  const spotRuntimes = data.history.spot.map(twapHistoryRuntimeSeconds);
  const active: TwapActiveRow[] = [
    ...data.active.perp.flatMap((twap): TwapActiveRow[] => {
      const market = perpByCoin.get(twap.coin);
      if (!market || twap.twapId === undefined) return [];
      return [
        {
          ...perpIdentity(market, twap.side),
          kind: "perp",
          perpMarket: market,
          twap,
          key: `perp-${String(twap.twapId)}`,
          twapId: twap.twapId,
          marketName: market.coin,
          baseLabel: twap.coin,
          isBuy: twap.isBuy,
          size: market.formatSizeFormatted(twap.size),
          executedSize: twap.hasExecution ? market.formatSizeFormatted(twap.executedSize) : MISSING,
          averagePrice: perpPrice(market, twap.averagePrice),
          startTime: twap.startTime,
          totalMinutes: twap.totalMinutes,
          // HL 触发后把 trigger 置 null，无值印缺值。
          triggerPrice: perpPrice(market, twap.triggerPrice),
          maxMinPrice: perpPrice(market, twap.stopPrice),
          reduceOnly: twap.reduceOnly,
        },
      ];
    }),
    ...data.active.spot.flatMap((twap): TwapActiveRow[] => {
      const market = spotByCoin.get(twap.coin);
      if (twap.twapId === undefined) return [];
      return [
        {
          ...spotIdentity(twap.coin, market, twap.side),
          kind: "spot",
          spotMarket: market,
          twap,
          key: `spot-${String(twap.twapId)}`,
          twapId: twap.twapId,
          marketName: market?.displayName ?? twap.coin,
          baseLabel: market?.baseDisplayName ?? twap.coin,
          isBuy: twap.isBuy,
          size: market?.formatSizeForDisplay(twap.size) ?? twap.size.toFixed(),
          executedSize: twap.hasExecution
            ? (market?.formatSizeForDisplay(twap.executedSize) ?? twap.executedSize.toFixed())
            : MISSING,
          averagePrice: spotPrice(market, twap.averagePrice),
          startTime: twap.startTime,
          totalMinutes: twap.totalMinutes,
          // spot TWAP 读模型（`SpotTwapOrder`）不发布触发价 / 价格边界。
          triggerPrice: MISSING,
          maxMinPrice: MISSING,
          reduceOnly: false,
        },
      ];
    }),
  ];

  const history: TwapHistoryRow[] = [
    ...data.history.perp.flatMap((twap, index): TwapHistoryRow[] => {
      const market = perpByCoin.get(twap.coin);
      if (!market) return [];
      const timestamp = twap.createdTime ?? twap.startTime;
      return [
        {
          ...perpIdentity(market, twap.side),
          twap,
          key: `perp-${String(twap.twapId ?? "?")}-${twap.status}-${String(timestamp)}`,
          timestamp,
          marketName: market.coin,
          baseLabel: twap.coin,
          isBuy: twap.isBuy,
          size: market.formatSizeFormatted(twap.size),
          executedSize: twap.hasExecution ? market.formatSizeFormatted(twap.executedSize) : MISSING,
          averagePrice: perpPrice(market, twap.averagePrice),
          totalRuntime: formatElapsedHms(perpRuntimes[index] ?? 0),
          triggerPrice: perpPrice(market, twap.triggerPrice),
          maxMinPrice: perpPrice(market, twap.stopPrice),
          reduceOnly: twap.reduceOnly,
          randomize: twap.randomize,
          status: twap.status,
          statusLabel: twap.statusLabel,
          ...(twap.errorDescription !== undefined
            ? { errorDescription: twap.errorDescription }
            : {}),
        },
      ];
    }),
    ...data.history.spot.flatMap((twap, index): TwapHistoryRow[] => {
      const market = spotByCoin.get(twap.coin);
      const timestamp = twap.createdTime ?? twap.startTime;
      return [
        {
          ...spotIdentity(twap.coin, market, twap.side),
          twap,
          key: `spot-${String(twap.twapId ?? "?")}-${twap.status}-${String(timestamp)}`,
          timestamp,
          marketName: market?.displayName ?? twap.coin,
          baseLabel: market?.baseDisplayName ?? twap.coin,
          isBuy: twap.isBuy,
          size: market?.formatSizeForDisplay(twap.size) ?? twap.size.toFixed(),
          executedSize: twap.hasExecution
            ? (market?.formatSizeForDisplay(twap.executedSize) ?? twap.executedSize.toFixed())
            : MISSING,
          averagePrice: spotPrice(market, twap.averagePrice),
          totalRuntime: formatElapsedHms(spotRuntimes[index] ?? 0),
          triggerPrice: MISSING,
          maxMinPrice: MISSING,
          reduceOnly: false,
          randomize: twap.randomize,
          status: twap.status,
          statusLabel: twap.statusLabel,
          ...(twap.errorDescription !== undefined
            ? { errorDescription: twap.errorDescription }
            : {}),
        },
      ];
    }),
  ];

  const fills: TwapFillRow[] = [
    ...data.fills.perp.flatMap((fill): TwapFillRow[] => {
      const market = perpByCoin.get(fill.coin);
      if (!market) return [];
      return [
        {
          ...perpIdentity(market, fill.side),
          fill,
          key: `perp-${String(fill.tid)}`,
          timestamp: fill.timestamp,
          marketName: market.coin,
          baseLabel: fill.coin,
          isBuy: fill.isBuy,
          direction: fill.directionLabel,
          price: perpPrice(market, fill.price),
          size: market.formatSizeFormatted(fill.size),
          tradeValue: formatOfficialQuote(fill.tradeValue),
          quoteLabel: "USDC",
          fee: formatOfficialQuote(fill.totalFee),
          feeLabel: "USDC",
          closedPnl: formatOfficialQuote(fill.netClosedPnl),
          pnlIsNegative: fill.netClosedPnl.isNegative(),
        },
      ];
    }),
    ...data.fills.spot.flatMap((fill): TwapFillRow[] => {
      const market = spotByCoin.get(fill.coin);
      return [
        {
          ...spotIdentity(fill.coin, market, fill.side),
          fill,
          key: `spot-${String(fill.tid)}`,
          timestamp: fill.timestamp,
          marketName: market?.displayName ?? fill.coin,
          baseLabel: market?.baseDisplayName ?? fill.coin,
          isBuy: fill.isBuy,
          price: spotPrice(market, fill.price),
          size: market?.formatSizeForDisplay(fill.size) ?? fill.size.toFixed(),
          tradeValue: formatOfficialQuote(fill.notional),
          quoteLabel: market?.quoteDisplayName ?? "",
          fee: fill.fee.toFixed(),
          feeLabel: market?.tokenDisplayName(fill.feeToken) ?? fill.feeToken,
          closedPnl: MISSING,
          pnlIsNegative: false,
        },
      ];
    }),
  ];

  return { active, history: newestFirst(history), fills: newestFirst(fills) };
}
