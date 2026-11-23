/**
 * 活跃市场读 hooks（ui 层，ADR-0018）。
 * - `useActiveCoin`：订 activeMarket store 的 canonical coin
 * - `useActiveMarket`：把 coin 解析成 PerpMarket 读投影（复用 usePerpMarket）
 * - `useActiveMarketReconciler`：单点自愈——非规范 coin → 规范 coin；非法 coin → 回落 default
 *
 * - `useActivePerpMarketSubscription`：壳的 URL 投影订阅
 *   （切币写口是 application 的 `selectMarket` 单例，经 `/shell` 以 `selectPerpMarket` 给壳）
 */
import { useEffect, useEffectEvent } from "react";
import { useStore } from "zustand";

import {
  activeMarketStore,
  DEFAULT_PERP_COIN,
  selectMarket,
  subscribeActiveMarket,
  type ActiveMarketState,
} from "../../../application/market/activeMarketStore";
import { resolveMarketHeal } from "../../../application/market/resolveMarketHeal";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpDexMultiverse } from "./universe/usePerpDexMultiverse";
import { usePerpMarket } from "./useMarketMid";

/** 当前 canonical 选中 coin（null = 尚未种子）。 */
export function useActiveCoin(): string | null {
  return useStore(activeMarketStore, (s) => s.coin);
}

/**
 * 订阅活跃 perp 市场的变更（壳的 URL 投影用）。listener 经 `useEffectEvent` 取最新闭包：调用方每次渲染给新闭包也不会重订。
 */
export function useActivePerpMarketSubscription(
  listener: (state: ActiveMarketState) => void,
): void {
  const onChange = useEffectEvent(listener);
  useEffect(() => subscribeActiveMarket((state) => onChange(state)), []);
}

/** 当前活跃 PerpMarket 读投影（coin 解析中 / 非法时 undefined——合法过渡态，消费方自行容忍）。 */
export function useActiveMarket(): PerpMarket | undefined {
  const coin = useActiveCoin();
  return usePerpMarket(coin ?? "");
}

/**
 * 单点自愈：universe 足以裁决 activeCoin 后，非规范（`btc` / `BTC-USD`）→ 规范 coin，非法 → default，
 * 均以 `selectMarket(…,{replace})` 写回（壳的 URL 投影随之 replace）。
 * `perpDexs` fail-soft 时只能裁决主 DEX；带前缀 coin 必须等 DEX roster 完整，避免把尚未
 * 发现的合法 HIP-3 市场误判为非法。
 * null→种子不在此处理（交 web adapter / native 入口），见 resolveMarketHeal 分工。
 */
export function useActiveMarketReconciler(): void {
  const coin = useActiveCoin();
  const { data: multiverse } = usePerpDexMultiverse();
  const canJudgeActiveCoin =
    multiverse !== undefined &&
    (coin === null || !coin.includes(":") || multiverse.dexRosterComplete);

  useEffect(() => {
    const heal = resolveMarketHeal(
      coin,
      multiverse?.markets ?? [],
      canJudgeActiveCoin,
      DEFAULT_PERP_COIN,
    );
    if (heal !== null) selectMarket(heal, { replace: true });
  }, [canJudgeActiveCoin, coin, multiverse]);
}
