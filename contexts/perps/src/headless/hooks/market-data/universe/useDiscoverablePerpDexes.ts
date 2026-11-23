/**
 * 可发现 Perp Dex 的读投影（ADR-0142 §4）：选择器 / 市场列表的**展示集合**判据。
 *
 * 复用 multiverse 与 `perpCategories` 两份已有缓存，零额外请求。ctx 取数不再按它框定——全部 dex
 * 的 ctx 走 `useAllAssetCtxs` 单订阅（ADR-0152）。
 */
import { useMemo } from "react";

import { deriveDiscoverablePerpDexes } from "../../../../domain/value-objects/discoverablePerpDex";
import { useAllPerpMarkets } from "../useMarketMid";
import { usePerpCategories } from "./usePerpCategories";

/** 可发现的 HIP-3 dex 集合（主 dex 恒可发现，不在其中）。`perpCategories` 未到时为空集。 */
export function useDiscoverablePerpDexes(): ReadonlySet<string> {
  const { markets } = useAllPerpMarkets();
  const categories = usePerpCategories().data;
  return useMemo(() => deriveDiscoverablePerpDexes(markets, categories), [markets, categories]);
}
