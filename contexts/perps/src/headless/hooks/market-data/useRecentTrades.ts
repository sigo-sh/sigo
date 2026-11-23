/**
 * useRecentTrades — 订阅单 coin 最近成交（行情层 TradesFeed 叶子直订，ADR-0015）。
 * 滚动缓冲（最新在前，上限 50）与一帧合批都在 feed 写侧完成；per-coin store
 * 使切 coin 串台结构性不可能（新 coin 从空列表起步）。
 */
import { useEffect } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { PerpTrade } from "../../../infrastructure/PerpsSubscriptionRepository";
import type { RecentTradesStatus } from "../../../infrastructure/realtime/marketDataFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

export interface RecentTradesResult {
  readonly status: RecentTradesStatus;
  readonly trades: ReadonlyArray<PerpTrade>;
  readonly retry: () => void;
}

export function useRecentTrades(
  coin: string | undefined,
  demand: MarketDataDemand,
): RecentTradesResult {
  const feed = usePerpsRuntime().trades;
  const { display, data } = demand;
  // coin 为 undefined（market 未解析）时不 retain → 不订阅空币；订阅只跟数据需求走（ADR-0130）。
  useEffect(
    () => (coin === undefined || !data ? undefined : feed.retain(coin)),
    [feed, coin, data],
  );
  const state = useDisplayStore(feed.storeFor(coin ?? ""), (s) => s, display);
  const retry = () => {
    if (coin !== undefined) feed.retry(coin);
  };
  return { status: state.status, trades: state.trades, retry };
}
