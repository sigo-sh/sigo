/**
 * 当前侧盘口 / 成交读模型：Yes 簿按侧镜像投影（买 Yes@p ≡ 卖 No@(1-p)），spread 吃未分组 raw 簿。
 * 两壳的盘口容器只拿算好的快照与指标做摆放，不再自己调投影函数（ADR-0009）。
 */
import {
  floorHlSizeToLot,
  isHlOrderBookRenderable,
  type HlOrderBookState,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import {
  projectOutcomeBookSide,
  projectOutcomeTradesSide,
} from "../../../application/market-data/projectOutcomeMarketSide";
import {
  projectOutcomeSpread,
  type OutcomeSpreadMetrics,
} from "../../../domain/calculators/projectOutcomeSpread";
import { OUTCOME_SZ_DECIMALS, type OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../../domain/value-objects/OutcomeSide";
import type { L2BookSnapshot, OutcomeTrade } from "../../../infrastructure/outcomeChannels";
import { useOutcomeOrderBook } from "../useOutcomeOrderBook";
import { useOutcomeRawOrderBook } from "../useOutcomeRawOrderBook";
import { useOutcomeRecentTrades } from "../useOutcomeRecentTrades";

export interface OutcomeSideOrderBook {
  /** Yes 簿的分组状态面（grouping 选项 / stale / 骨架判定）。 */
  readonly orderBook: HlOrderBookState<L2BookSnapshot>;
  /** 可渲染时的当前侧展示快照；分组簿未就绪或无市场 → undefined。 */
  readonly snapshot: L2BookSnapshot | undefined;
  /** 当前侧未分组最优报价的价差（官方同口径，以中点为分母）。 */
  readonly spreadMetrics: OutcomeSpreadMetrics;
  /** 未分组簿已到且两侧皆空（SIGLA-1569 空簿态）。 */
  readonly isEmpty: boolean;
  /** 盘口份额列格式化：截 lot 后无尾零（outcome 合约 szDecimals 恒定）。 */
  readonly formatSize: (sz: string) => string;
}

function formatOutcomeBookSize(sz: string): string {
  return floorHlSizeToLot(sz, OUTCOME_SZ_DECIMALS).toFixed();
}

export function useOutcomeSideOrderBook(
  market: OutcomeMarket | undefined,
  side: OutcomeSide,
  demand: MarketDataDemand,
): OutcomeSideOrderBook {
  const orderBook = useOutcomeOrderBook(market, demand);
  const rawBook = useOutcomeRawOrderBook(market?.yesCoin, demand);
  const projectedRaw =
    rawBook !== undefined && market !== undefined
      ? projectOutcomeBookSide(rawBook, market, side)
      : undefined;
  // 各派生单独成值：spread 只随 raw 簿变，分组簿的帧不该换掉它的引用（下游按引用比对）。
  const spreadMetrics = projectOutcomeSpread(projectedRaw);
  const isEmpty =
    projectedRaw !== undefined && projectedRaw.asks.length === 0 && projectedRaw.bids.length === 0;
  const snapshot =
    isHlOrderBookRenderable(orderBook) && market !== undefined
      ? projectOutcomeBookSide(orderBook.snapshot, market, side)
      : undefined;
  return { orderBook, snapshot, spreadMetrics, isEmpty, formatSize: formatOutcomeBookSize };
}

/** 当前侧最近成交：No 侧取补价并反转买卖方向，与镜像盘口语义一致；无市场 → 空列表。 */
export function useOutcomeSideRecentTrades(
  market: OutcomeMarket | undefined,
  side: OutcomeSide,
): ReadonlyArray<OutcomeTrade> {
  const yesTrades = useOutcomeRecentTrades(market?.yesCoin);
  return market === undefined ? [] : projectOutcomeTradesSide(yesTrades, market, side);
}
