/**
 * spot token index → 显示名（ADR-0179）：给 perps 选择器 entry 注入 dex 抵押币符号（SIGLA-595）。
 * perps 不依赖 spot，由壳从这里取来传给 `usePerpSelectorEntries`。复用 spot markets 查询缓存。
 */
import { useMemo } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import { spotTokenSymbolByIndex } from "../../../application/market-selector/spotSelectorEntry";
import { useSpotMarkets } from "../market-data/useSpotMarkets";

export function useSpotTokenSymbolByIndex(demand: MarketDataDemand): ReadonlyMap<number, string> {
  const { tokens } = useSpotMarkets(demand);
  return useMemo(() => spotTokenSymbolByIndex(tokens), [tokens]);
}
