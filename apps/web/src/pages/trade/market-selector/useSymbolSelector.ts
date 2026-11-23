/**
 * MarketSelector 列表状态：三个 context 的 Selector Entry（ADR-0179）→ 选择器行（display 投影）→
 * `@sigla/market-selector` 语义。tab 归属、子类、Strict、全局搜索、排序预设、列模板全部由共享包决定
 * （ADR-0142）；本 hook 只负责组合三个 entry hook、display 投影和把偏好写回共享 store。
 */
import { useState } from "react";

import {
  createFrozenDerivation,
  createIncrementalRows,
  MARKET_SELECTOR_MAIN_TABS,
  selectMarkets,
  setMarketSelectorMainTab,
  setMarketSelectorSortPreset,
  setMarketSelectorStrict,
  setMarketSelectorSubTab,
  useMarketSelectorPreferences,
  type MarketSelectorMainTab,
  type MarketSelectorSelection,
  type MarketSelectorSortPreset,
  type MarketSelectorSubTabGroup,
} from "@sigla/market-selector";
import { useOutcomeSelectorEntries } from "@sigla/outcome";
import { usePerpSelectorEntries } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, IDLE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useSpotMarketCapDisplay,
  useSpotSelectorEntries,
  useSpotTokenSymbolByIndex,
} from "@sigla/spot";

import { selectorRowEntry, type MarketSelectorEntry, type SelectorRow } from "./selectorRows";

export interface UseSymbolSelectorResult {
  /** 共享包算出的当轮视图：行、子类、生效预设、列模板、徽章 / Strict 可见性、收藏计数。 */
  readonly selection: MarketSelectorSelection<SelectorRow>;
  /** 偏好里的一级 tab（Outcome 不可用时已回落 All）；搜索态下仍是清空后要回去的那个 tab。 */
  /** Spot 计价币子类键（L1 名，如 `USDT0`）→ chip 文案（显示名 `USDT`）。 */
  readonly spotQuoteLabels: ReadonlyMap<string, string>;
  readonly mainTab: MarketSelectorMainTab;
  readonly visibleTabs: ReadonlyArray<MarketSelectorMainTab>;
  readonly setMainTab: (tab: MarketSelectorMainTab) => void;
  readonly setSubTab: (group: MarketSelectorSubTabGroup, value: string) => void;
  readonly strict: boolean;
  readonly setStrict: (value: boolean) => void;
  readonly setSortPreset: (preset: MarketSelectorSortPreset) => void;
  readonly keyword: string;
  readonly setKeyword: (keyword: string) => void;
}

export interface UseSymbolSelectorOptions {
  /**
   * 壳级开关（官方那个 feature flag 的位置）。
   */
  readonly outcomeAllowed: boolean;
  /**
   * 选择器是否展开——只用来给现货 Market Cap 覆盖表**懒取**把门（SIGLA-429 D6）；其余状态与它无关。
   * 写成具名字段而不是第二个位置布尔：漏传时是类型错误，不是「静默不取数」。
   */
  readonly isOpen: boolean;
}

const NO_OUTCOME_ENTRIES: ReadonlyArray<MarketSelectorEntry> = [];

/** Outcome tab 显隐由壳级 feature flag 裁决。 */
export function visibleMainTabs(outcomeEnabled: boolean): ReadonlyArray<MarketSelectorMainTab> {
  return outcomeEnabled
    ? MARKET_SELECTOR_MAIN_TABS
    : MARKET_SELECTOR_MAIN_TABS.filter((tab) => tab !== "outcome");
}

export function useSymbolSelector({
  outcomeAllowed,
  isOpen,
}: UseSymbolSelectorOptions): UseSymbolSelectorResult {
  // 三个 context 各自吞自己的读模型 fan-in、按行增量（ADR-0179）；壳只拼接 + display 投影。
  const perp = usePerpSelectorEntries(ACTIVE_MARKET_DATA_DEMAND, {
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(ACTIVE_MARKET_DATA_DEMAND),
  });
  const spot = useSpotSelectorEntries(ACTIVE_MARKET_DATA_DEMAND);
  // Outcome 被壳级开关关掉 ⇒ 不取数（inactive demand），拼接时也跳过。
  const outcome = useOutcomeSelectorEntries(
    outcomeAllowed ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
  );
  // 官方口径的现货市值覆盖表；取不到就是空表 ⇒ 整列回落自算值，不影响别的列。
  const marketCap = useSpotMarketCapDisplay(isOpen);
  const visibleTabs = visibleMainTabs(outcomeAllowed);

  const storedPreferences = useMarketSelectorPreferences();
  // Outcome 被壳级开关关掉时按 All 展示，不回写——开关打开后仍回到用户的选择。
  const preferences =
    storedPreferences.mainTab === "outcome" && !outcomeAllowed
      ? { ...storedPreferences, mainTab: "all" as const }
      : storedPreferences;
  const [keyword, setKeyword] = useState("");

  // display 投影按行增量（ADR-0151 决策 1）：context 侧未变的 entry 跨轮同一引用，这里命中即复用行对象。
  // 外面再套一层按输入把关的派生：entry 数组一个没变（关键词 / 偏好变化）就连条目都不组装——`update`
  // 会改动缓存对象，React Compiler 不缓存它。选择器不做失焦冻结（`frozen` 恒 false）。
  const [rowCache] = useState(createIncrementalRows<SelectorRow>);
  const [rowsDerivation] = useState(
    createFrozenDerivation<ReadonlyArray<unknown>, ReadonlyArray<SelectorRow>>,
  );
  const outcomeEntries = outcomeAllowed ? outcome.entries : NO_OUTCOME_ENTRIES;
  const rows = rowsDerivation.read(
    [perp.entries, spot.entries, outcomeEntries, marketCap],
    () =>
      rowCache.update(
        [...perp.entries, ...spot.entries, ...outcomeEntries].map((entry: MarketSelectorEntry) =>
          selectorRowEntry(entry, marketCap),
        ),
      ),
    false,
  );

  const selection = selectMarkets(rows, { preferences, searchQuery: keyword });

  return {
    selection,
    spotQuoteLabels: spot.quoteLabels,
    mainTab: preferences.mainTab,
    visibleTabs,
    setMainTab: setMarketSelectorMainTab,
    setSubTab: setMarketSelectorSubTab,
    strict: preferences.strict,
    setStrict: setMarketSelectorStrict,
    setSortPreset: setMarketSelectorSortPreset,
    keyword,
    setKeyword,
  };
}
