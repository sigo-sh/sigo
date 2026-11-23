import { useEffect, useEffectEvent } from "react";
import { useStore } from "zustand";

import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";

import {
  activeSpotMarketStore,
  DEFAULT_SPOT_COIN,
  selectSpotMarket,
  subscribeActiveSpotMarket,
  type ActiveSpotMarketState,
} from "../../../application/market/activeSpotMarketStore";
import {
  resolveSpotMarketLocator,
  spotMarketLocator,
} from "../../../application/market/spotMarketLocator";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotMarkets } from "./useSpotMarkets";

/** 活跃 spot 市场的**定位串**（URL coin 段，见 `spotMarketLocator`）；不是身份——身份比对用 `useActiveSpotMarket()?.wsCoin`。 */
export function useActiveSpotCoin(): string {
  return useStore(activeSpotMarketStore, (s) => s.coin);
}

/**
 * 订阅活跃 spot 市场的变更（壳的 URL 投影用）。listener 经 `useEffectEvent` 取最新闭包：调用方每次渲染给新闭包也不会重订。
 */
export function useActiveSpotMarketSubscription(
  listener: (state: ActiveSpotMarketState) => void,
): void {
  const onChange = useEffectEvent(listener);
  useEffect(() => subscribeActiveSpotMarket((state) => onChange(state)), []);
}

export function useActiveSpotMarket(demand: MarketDataDemand): SpotMarket | undefined {
  const coin = useActiveSpotCoin();
  const { markets } = useSpotMarkets(demand);
  return resolveSpotMarketLocator(coin, markets)?.market;
}

/**
 * universe 就绪后对账 active 定位串：解析不到 → 回落 HYPE/USDC 或首个市场；解析到但非规范形
 *（L1 名旧链接 `TZERO/USDC`、胜者的 `@NNN`）→ 改写成规范定位串。两者都以 replace 意图写回，
 * 壳的 URL 投影随之 replace（不进历史）。
 */
// 对账器挂在壳根、与屏无关：市场列表要恒在，否则 activeCoin 的回落判断会在失焦期停摆。
export function useActiveSpotMarketReconciler(): void {
  const coin = useActiveSpotCoin();
  const { markets, isLoading } = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);

  useEffect(() => {
    if (isLoading || markets.length === 0) return;
    const resolved = resolveSpotMarketLocator(coin, markets);
    if (resolved !== null) {
      if (!resolved.isCanonical) selectSpotMarket(resolved.locator, { replace: true });
      return;
    }
    const fallback =
      resolveSpotMarketLocator(DEFAULT_SPOT_COIN, markets)?.locator ??
      spotMarketLocator(markets[0]!, markets);
    selectSpotMarket(fallback, { replace: true });
  }, [coin, markets, isLoading]);
}
