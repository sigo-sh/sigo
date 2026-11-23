/**
 * 选择器 perp entries（ADR-0179）：吞 perps 读模型的 hook fan-in（全 multiverse 市场 / 全 dex ctx /
 * 可发现 Perp Dex / categories / annotations / 抵押币 / 收藏），产出 `SelectorEntry` 端口实现。
 *
 * 按行增量（未变 entry 跨轮同一引用）+ 失焦冻结（`demand.data === false` 交回上一份快照，
 * ADR-0130 / 0151）；缓存按 hook 实例持有，不跨屏共享（ADR-0025）。
 */
import { useState } from "react";

import { createSelectorEntryCache, type SelectorEntries } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  perpSelectorCacheEntries,
  type PerpSelectorEntry,
  type PerpSelectorInputs,
} from "../../../application/market-selector/perpSelectorEntry";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useCoinFavorites } from "../../stores/coinFavorites";
import { useDiscoverablePerpDexes } from "../market-data/universe/useDiscoverablePerpDexes";
import { usePerpAnnotations } from "../market-data/universe/usePerpAnnotations";
import { usePerpCategories } from "../market-data/universe/usePerpCategories";
import { usePerpCollateralTokenIndexes } from "../market-data/universe/usePerpDexMultiverse";
import { useAllAssetCtxs } from "../market-data/useAllAssetCtxs";
import { useAllPerpMarkets } from "../market-data/useMarketMid";

export interface UsePerpSelectorEntriesOptions {
  /**
   * spot token index → 符号（壳从 `@sigla/spot` 包根取来注入；perps 不依赖 spot）。
   * HIP-3 计价 = 该 dex 抵押币符号，查不到就不显示（SIGLA-595）。
   */
  readonly tokenSymbolByIndex: ReadonlyMap<number, string>;
}

const NO_ENTRIES: ReadonlyArray<PerpSelectorEntry> = [];

export function usePerpSelectorEntries(
  demand: MarketDataDemand,
  { tokenSymbolByIndex }: UsePerpSelectorEntriesOptions,
): SelectorEntries<PerpSelectorEntry> {
  const { markets, isLoading } = useAllPerpMarkets();
  const inputs: PerpSelectorInputs = {
    markets,
    // 全部 perp dex 的 ctx 一份 Map（WS allDexsAssetCtxs 单订阅，ADR-0152）。
    ctxs: useAllAssetCtxs(demand),
    discoverableHip3Dexes: useDiscoverablePerpDexes(),
    categories: usePerpCategories().data,
    annotations: usePerpAnnotations(demand),
    collateralTokenIndexes: usePerpCollateralTokenIndexes(),
    tokenSymbolByIndex,
    favorites: useCoinFavorites(),
    network: usePerpsRuntime().network,
  };
  const [cache] = useState(createSelectorEntryCache<PerpSelectorEntry>);
  // 依赖 = inputs 的全部字段：组装只读 inputs，结构上漏不了依赖。
  const entries = cache.read(
    Object.values(inputs),
    () => perpSelectorCacheEntries(inputs),
    !demand.data,
  );
  return { entries: entries ?? NO_ENTRIES, isLoading: entries === null || isLoading };
}
