/**
 * useSpotLastPriceChange —— 订阅单 coin 的最新成交价 + 方向（行情层 SpotTradesFeed 叶子直订）。
 *
 * `lastPx` / `direction` 在 feed **写侧**每帧派生一次（ADR-0015）；本 hook 只订这两个标量，
 * 成交列表滚动但价格未变时订阅者不重渲。口径与 perps `useLastPriceChange` 一致。
 */
import { useEffect } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotPriceChange } from "../../../infrastructure/spotMarketDataFeeds";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

export type { SpotPriceChange };

export interface SpotLastPriceChange {
  /** 最新成交价；无成交时为 undefined。 */
  readonly lastPx: string | undefined;
  /** 方向；不足以判断时为 "flat"。 */
  readonly direction: SpotPriceChange;
}

export function useSpotLastPriceChange(
  coin: string,
  demand: MarketDataDemand,
): SpotLastPriceChange {
  const feed = useSpotRuntime().trades;
  const { display, data } = demand;
  // 订阅只跟数据需求走：sheet 遮挡（display=false）不退订，已收到的数据原样保留（ADR-0130）。
  useEffect(() => {
    if (!coin || !data) return;
    return feed.retain(coin);
  }, [feed, coin, data]);
  const lastPx = useDisplayStore(feed.storeFor(coin), (state) => state.lastPx, display);
  const direction = useDisplayStore(feed.storeFor(coin), (state) => state.direction, display);
  return { lastPx, direction };
}
