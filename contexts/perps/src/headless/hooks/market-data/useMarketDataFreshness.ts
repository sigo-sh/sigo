/**
 * 行情新鲜度读口（ADR-0324，SIG-69）：mids / 标记价各自 raw channel 的 `FreshnessSource`，壳只渲染不判时。
 *
 * 只读新鲜度，不 retain、不订阅数据——数据由 `useMarketMid` / `useMarkPrice` 的调用方持有；
 * 没人 retain 时 transport 判 `stale`，所以这两个 hook 应与对应数据 hook 在同一块里一起用。
 */
import { useSyncExternalStore } from "react";

import type { FeedFreshness } from "@sigla/shared-kernel";

import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

/** 某 coin 标记价（`activeAssetCtx`）的新鲜度；coin 未就位恒 `fresh`（没有数据可陈旧）。 */
export function useMarkPriceFreshness(coin: string | undefined): FeedFreshness {
  const feed = usePerpsRuntime().assetCtx;
  const source = feed.freshnessFor(coin ?? "");
  const read = (): FeedFreshness => (coin ? source.getSnapshot() : "fresh");
  return useSyncExternalStore(source.subscribe, read, read);
}

/** 全市场 mids（`allMids`；HIP-3 传其 `perpDex`）的新鲜度。 */
export function useMidsFreshness(dex?: string | null): FeedFreshness {
  const runtime = usePerpsRuntime();
  const source = (dex == null ? runtime.mids : runtime.dexMids(dex)).freshness;
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}
