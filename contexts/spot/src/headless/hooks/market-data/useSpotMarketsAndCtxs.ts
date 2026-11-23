/**
 * useSpotMarketsAndCtxs —— 全 spot 市场列表 + 实时 ctx 快照（供 SymbolSelector 排序/展示）。
 * Wave 4（ADR-0030）后：markets 60s HTTP，ctxs 改 spotAssetCtxs WS 实时驱动。
 * ctxs 键为 wsCoin（如 "@1035"），消费方通过 market.wsCoin 查询。
 *
 * 帧下沉 feed store 后（ADR-0129 决策 3）：订阅与 rAF 合帧归 `ctxsFeed`，本 hook 只做 retain
 * 与切片订阅——一帧多条推送只触发一次 render，没有订阅者时连合帧都不做。
 */
import { useEffect } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotAssetCtx } from "../../../domain/SpotAssetCtx";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";
import { useSpotMarkets } from "./useSpotMarkets";

export function useSpotMarketsAndCtxs(demand: MarketDataDemand): {
  readonly markets: ReturnType<typeof useSpotMarkets>["markets"];
  readonly tokenWeiDecimals: ReturnType<typeof useSpotMarkets>["tokenWeiDecimals"];
  readonly tokens: ReturnType<typeof useSpotMarkets>["tokens"];
  readonly ctxs: ReadonlyMap<string, SpotAssetCtx>;
  readonly isLoading: boolean;
} {
  const { markets, tokens, tokenWeiDecimals, isLoading } = useSpotMarkets(demand);
  const ctxs = useSpotCtxsFrame(demand);

  return { markets, tokens, tokenWeiDecimals, ctxs, isLoading };
}

/** 当帧全市场 ctx（键 = wsCoin）。只要价格帧、不要市场元数据的消费方直接用它。 */
export function useSpotCtxsFrame(demand: MarketDataDemand): ReadonlyMap<string, SpotAssetCtx> {
  return useSpotCtxsSelection(demand, (ctxs) => ctxs);
}

/**
 * 当帧 ctx 的切片订阅：selector 结果浅比较不变就不重渲。只关心少数市场的消费方用它，
 * 别的市场 tick（全帧每推一次都换 Map 身份）不该把它带着重渲。
 */
export function useSpotCtxsSelection<T>(
  demand: MarketDataDemand,
  selector: (ctxs: ReadonlyMap<string, SpotAssetCtx>) => T,
): T {
  const feed = useSpotRuntime().ctxsFeed;
  // 两根轴分开（ADR-0115）：`data` 决定订阅在不在，`display` 决定合帧要不要推给 store。
  const { data, display } = demand;
  // 数据持有与展示持有分两个 effect：display 进同一个 effect 的依赖会让翻转时 refs 瞬间归零、
  // WS 退订重订（SIGLA-1444）。
  useEffect(() => (data ? feed.retain({ display: false }) : undefined), [feed, data]);
  useEffect(() => (data && display ? feed.retain() : undefined), [feed, data, display]);
  // 读也要 gate：帧落在**共享** store 上，另一屏还在展示时它照样在变。
  return useDisplayStore(feed.store, (s) => selector(s.ctxs), display);
}
