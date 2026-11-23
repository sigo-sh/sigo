/**
 * 选择器 spot entries（ADR-0179）：吞 spot 读模型的 hook fan-in（市场 + ctx 帧 + 收藏），
 * 产出 `SelectorEntry` 端口实现。按行增量 + 失焦冻结（ADR-0130 / 0151），缓存按 hook 实例持有。
 */
import { useState } from "react";

import { createSelectorEntryCache, type SelectorEntries } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  spotSelectorCacheEntries,
  type SpotSelectorEntry,
  type SpotSelectorInputs,
} from "../../../application/market-selector/spotSelectorEntry";
import { spotQuoteDisplayNames } from "../../../application/market/spotMarketLocator";
import { useSpotFavorites } from "../../stores/spotFavorites";
import { useSpotMarketsAndCtxs } from "../market-data/useSpotMarketsAndCtxs";

export interface SpotSelectorEntries extends SelectorEntries<SpotSelectorEntry> {
  /** Spot 计价币子类键（L1 名，如 `USDT0`）→ chip 文案（显示名 `USDT`）。 */
  readonly quoteLabels: ReadonlyMap<string, string>;
}

const NO_ENTRIES: ReadonlyArray<SpotSelectorEntry> = [];

export function useSpotSelectorEntries(demand: MarketDataDemand): SpotSelectorEntries {
  const { markets, ctxs, isLoading } = useSpotMarketsAndCtxs(demand);
  const inputs: SpotSelectorInputs = { markets, ctxs, favorites: useSpotFavorites() };
  const [cache] = useState(createSelectorEntryCache<SpotSelectorEntry>);
  // 依赖 = inputs 的全部字段：组装只读 inputs，结构上漏不了依赖。
  const entries = cache.read(
    Object.values(inputs),
    () => spotSelectorCacheEntries(inputs),
    !demand.data,
  );
  return {
    entries: entries ?? NO_ENTRIES,
    isLoading: entries === null || isLoading,
    quoteLabels: spotQuoteDisplayNames(markets),
  };
}
