/**
 * useSpotRecentTrades — 订阅单 coin 最近成交（行情层 SpotTradesFeed 叶子直订，ADR-0015）。
 * 最新在前，上限 50；per-coin store 保证切 coin 串台结构性不可能。
 */
import { useEffect } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotRecentTrade } from "../../../domain/entities/SpotRecentTrade";
import type {
  SpotRecentTradesStatus,
  SpotTrade,
} from "../../../infrastructure/spotMarketDataFeeds";
import { projectSpotRecentTrades } from "../../../infrastructure/spotRecentTradeMapper";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

export interface SpotRecentTradesResult {
  readonly status: SpotRecentTradesStatus;
  readonly trades: ReadonlyArray<SpotTrade>;
  /** `trades` 逐条的读模型（同序同长；买卖方地址已解码，identity / Explorer 可追溯性归 entity）。 */
  readonly rows: ReadonlyArray<SpotRecentTrade>;
  /** 重拉 seed 快照（`failed` 档的 Retry 用）；口径同 perps `useRecentTrades`。 */
  readonly retry: () => void;
}

// 按帧数组身份缓存投影：同一帧多次渲染不重建实体（per-coin store，数组身份只属一个 coin）。
const rowsByFrame = new WeakMap<ReadonlyArray<SpotTrade>, ReadonlyArray<SpotRecentTrade>>();

function recentTradeRowsOf(
  coin: string,
  trades: ReadonlyArray<SpotTrade>,
): ReadonlyArray<SpotRecentTrade> {
  const cached = rowsByFrame.get(trades);
  if (cached) return cached;
  const rows = projectSpotRecentTrades(coin, trades);
  rowsByFrame.set(trades, rows);
  return rows;
}

export function useSpotRecentTrades(
  coin: string,
  demand: MarketDataDemand,
): SpotRecentTradesResult {
  const feed = useSpotRuntime().trades;
  const { display, data } = demand;
  // 订阅只跟数据需求走：sheet 遮挡（display=false）不退订，已收到的数据原样保留（ADR-0130）。
  useEffect(() => {
    if (!coin || !data) return;
    return feed.retain(coin);
  }, [feed, coin, data]);
  const state = useDisplayStore(feed.storeFor(coin), (s) => s, display);
  const retry = () => {
    if (coin) feed.retry(coin);
  };
  return {
    status: state.status,
    trades: state.trades,
    rows: recentTradeRowsOf(coin, state.trades),
    retry,
  };
}
