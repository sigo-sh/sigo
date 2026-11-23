/**
 * `useLastPriceChange` —— 订阅单 coin 的最新价 + 方向（行情层 TradesFeed 叶子直订）。
 *
 * `lastPx` / `direction` 在 feed **写侧**每帧派生一次（ADR-0015）；本 hook 只订
 * 这两个标量——成交列表滚动但价格未变时，订阅者不重渲（旧版吃整张 trades
 * 数组，每条成交都触发消费组件重渲）。
 */
import { useEffect } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { PriceChange } from "../../../infrastructure/realtime/marketDataFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

export type { PriceChange };

export interface LastPriceChange {
  /** 最新成交价；无成交时为 undefined。 */
  readonly lastPx: string | undefined;
  /** 方向；不足以判断时为 "flat"。 */
  readonly direction: PriceChange;
}

export function useLastPriceChange(
  coin: string | undefined,
  demand: MarketDataDemand,
): LastPriceChange {
  const feed = usePerpsRuntime().trades;
  const { display, data } = demand;
  // coin 为 undefined（market 未解析）时不 retain → 不订阅空币；订阅只跟数据需求走（ADR-0130）。
  useEffect(
    () => (coin === undefined || !data ? undefined : feed.retain(coin)),
    [feed, coin, data],
  );
  const lastPx = useDisplayStore(feed.storeFor(coin ?? ""), (s) => s.lastPx, display);
  const direction = useDisplayStore(feed.storeFor(coin ?? ""), (s) => s.direction, display);
  return { lastPx, direction };
}
