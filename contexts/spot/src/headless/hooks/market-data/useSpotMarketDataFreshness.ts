/**
 * spot 行情新鲜度读口（ADR-0324，SIG-182）：口径与 perps `useMarkPriceFreshness` 一致，壳只渲染不判时。
 *
 * 只读新鲜度，不 retain、不订阅数据——调用方须先经 `useSpotAssetCtx` / `useSpotMarketsAndCtxs`
 * retain 对应 ctx feed（同一块里一起用）：没人 retain 时 transport 判 `stale`，读到的不是数据真实态。
 */
import { useSyncExternalStore } from "react";

import { ALWAYS_FRESH, type FeedFreshness } from "@sigla/shared-kernel";

import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

/**
 * 某 spot coin（wsCoin）`activeSpotAssetCtx` 的新鲜度；coin 未就位恒 `fresh`（没有数据可陈旧）。
 * coin 为空时读常量 `ALWAYS_FRESH`，不向 feed 要源——否则会为 `""` 惰性建一份永不释放的源。
 */
export function useSpotAssetCtxFreshness(wsCoin: string | undefined): FeedFreshness {
  const feed = useSpotRuntime().assetCtxFeed;
  const source = wsCoin ? feed.freshnessFor(wsCoin) : ALWAYS_FRESH;
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}

/** 全市场 `spotAssetCtxs`（Assets 估值读全市场价）的新鲜度。 */
export function useSpotAssetCtxsFreshness(): FeedFreshness {
  const source = useSpotRuntime().ctxsFeed.freshness;
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}
