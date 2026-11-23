/**
 * 选择器 outcome entries（ADR-0179）：吞 outcome universe + 收藏，产出 `SelectorEntry` 端口实现。
 * 按行增量 + 失焦冻结（ADR-0130 / 0151），缓存按 hook 实例持有。
 */
import { useState } from "react";

import { createSelectorEntryCache, type SelectorEntries } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  outcomeSelectorCacheEntries,
  type OutcomeSelectorEntry,
  type OutcomeSelectorInputs,
} from "../../../application/market-selector/outcomeSelectorEntry";
import { useOutcomeFavorites } from "../../stores/outcomeFavorites";
import { useOutcomeUniverse } from "../useOutcomeUniverse";

const NO_ENTRIES: ReadonlyArray<OutcomeSelectorEntry> = [];

export function useOutcomeSelectorEntries(
  demand: MarketDataDemand,
): SelectorEntries<OutcomeSelectorEntry> {
  const { markets, isLoading } = useOutcomeUniverse(demand);
  const inputs: OutcomeSelectorInputs = { markets, favorites: useOutcomeFavorites() };
  const [cache] = useState(createSelectorEntryCache<OutcomeSelectorEntry>);
  // 依赖 = inputs 的全部字段：组装只读 inputs，结构上漏不了依赖。
  const entries = cache.read(
    Object.values(inputs),
    () => outcomeSelectorCacheEntries(inputs),
    !demand.data,
  );
  return { entries: entries ?? NO_ENTRIES, isLoading: entries === null || isLoading };
}
