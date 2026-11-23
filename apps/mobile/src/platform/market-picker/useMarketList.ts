/**
 * mobile 市场列表的状态：三个 context 的 Selector Entry（ADR-0179）→ 列表行（display 投影）→
 * `@sigla/market-selector` 语义。picker sheet 与 All markets 页共用（spec §9）：tab 归属、子类、Strict、全局搜索、
 * 排序预设全部由共享包决定，偏好走同一个单 key store，两处天然同步。本文件只负责组合与 display 投影。
 * 首页行情预览只取 {@link useMarketListRows}（同一份行，自带档位态，不读偏好）。
 */
import { useState } from "react";

import {
  createFrozenDerivation,
  createIncrementalRows,
  selectMarkets,
  useMarketSelectorPreferences,
  type FrozenDerivation,
  type MarketSelectorMainTab,
  type MarketSelectorPreferences,
  type MarketSelectorSelection,
} from "@sigla/market-selector";
import { useOutcomeSelectorEntries } from "@sigla/outcome";
import { usePerpSelectorEntries } from "@sigla/perps";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotSelectorEntries, useSpotTokenSymbolByIndex } from "@sigla/spot";

import { useScreenDemand } from "../navigation/screenDemandContext";
import { marketListRowEntry, type MarketListRow } from "./marketListProjection";

export interface MarketListState {
  /**
   * 全 multiverse 的列表行（未过滤、未排序）。**各页共享同一份**——横滑版式下同时有 ±1 共三页在场，
   * 只有 `selectMarkets` 的过滤与排序按页各跑一次，行的适配与格式化仍只跑一次（见 `useMarketListRows`）。
   */
  readonly rows: ReadonlyArray<MarketListRow>;
  /** 本轮生效的偏好（OI 已回落，见 {@link resolveMobilePreferences}）。 */
  readonly preferences: MarketSelectorPreferences;
  readonly searchQuery: string;
  /** 偏好里的一级 tab；搜索态下仍是清空后要回去的那个 tab。 */
  readonly mainTab: MarketSelectorMainTab;
  readonly strict: boolean;
  readonly isLoading: boolean;
}

export interface MarketListRows {
  /** 全 multiverse 的列表行（未过滤、未排序），成员与顺序交给 `selectMarkets`。 */
  readonly rows: ReadonlyArray<MarketListRow>;
  readonly isLoading: boolean;
}

/** 三个 context 的 entries → 列表行。All markets 页 / picker / 首页预览同一份行，保证首页前 5 = All markets 页前 5。 */
export function useMarketListRows(demand: MarketDataDemand): MarketListRows {
  // 各 context 吞自己的读模型 fan-in、按行增量、失焦冻结（ADR-0179 / 0151 决策 3）；壳只拼接 + display 投影。
  const perp = usePerpSelectorEntries(demand, {
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(demand),
  });
  const spot = useSpotSelectorEntries(demand);
  const outcome = useOutcomeSelectorEntries(demand);

  // display 投影按行增量：未变的 entry 跨轮同一引用 ⇒ 行对象同一引用，未变的可见行不重渲。缓存按 hook 实例
  // 持有，首页与 All markets 页各一份（不共享市场表，ADR-0025）。外层按 entry 数组把关：失焦时三个 hook 交回
  // 冻结快照（同一引用），这里自然零派生。
  const [rowCache] = useState(createIncrementalRows<MarketListRow>);
  const [rowsDerivation] = useState(
    createFrozenDerivation<ReadonlyArray<unknown>, ReadonlyArray<MarketListRow>>,
  );
  const rows = rowsDerivation.read(
    [perp.entries, spot.entries, outcome.entries],
    () =>
      rowCache.update(
        [...perp.entries, ...spot.entries, ...outcome.entries].map(marketListRowEntry),
      ),
    false,
  );

  return { rows, isLoading: perp.isLoading || spot.isLoading || outcome.isLoading };
}

/**
 * 偏好 → 本轮生效值（只影响当轮、不回写）：
 * mobile 表头只有 Vol / 24h 可点、没有 OI 入口：存量 OI 预设按 volume 排（同混排视图的回落口径）。
 */
export function resolveMobilePreferences(
  stored: MarketSelectorPreferences,
): MarketSelectorPreferences {
  return {
    ...stored,
    sortPreset: stored.sortPreset === "openInterest" ? "volume" : stored.sortPreset,
  };
}

export function useMarketList(searchQuery: string): MarketListState {
  const { rows, isLoading } = useMarketListRows(useScreenDemand());
  const storedPreferences = useMarketSelectorPreferences();
  const preferences = resolveMobilePreferences(storedPreferences);

  return {
    rows,
    preferences,
    searchQuery,
    mainTab: preferences.mainTab,
    strict: preferences.strict,
    isLoading,
  };
}

/**
 * 指定一级 tab 的成员 / 顺序 / 子类 / 列模板。纯函数，**每页各调一次**。
 *
 * 覆写 `mainTab` 这一手与既有的 Outcome / OI 回落同形（都只影响当轮、不回写 store），web 壳算
 * 当前页时也是这么做的。搜索态（`searchQuery` 非空）下 `selectMarkets` 强制 `view="search"`、
 * 整个忽略 `tab`——横滑版式因此在搜索态直接换成单列表，不走 pager。
 */
export function selectMarketsForTab(
  state: MarketListState,
  tab: MarketSelectorMainTab,
): MarketSelectorSelection<MarketListRow> {
  return selectMarkets(state.rows, {
    preferences: { ...state.preferences, mainTab: tab },
    searchQuery: state.searchQuery,
  });
}

/**
 * 按页持有的选择缓存（`useState(createTabSelectionCache)`，ADR-0151 决策 3）：`selectMarkets` 只在
 * 「行快照引用 / 生效偏好 / 搜索词」变了时重跑。行快照失焦即冻结，失焦期间因此零重排。
 */
export interface TabSelectionCache {
  /**
   * `frozen=true`（pager 里的非当前页）原样交回上一次的结果；成为当前页时再按最新输入算一次。
   * 上一次结果若算于加载中（行未就绪），照常重算，不冻。
   */
  select(
    state: MarketListState,
    tab: MarketSelectorMainTab,
    frozen: boolean,
  ): MarketSelectorSelection<MarketListRow>;
}

export function createTabSelectionCache(): TabSelectionCache {
  const selectionMemo: FrozenDerivation<
    ReadonlyArray<unknown>,
    MarketSelectorSelection<MarketListRow>
  > = createFrozenDerivation();
  // 加载中算出的结果不配冻：邻页要是冻在「行还没到」的空结果上，横滑时就是一页空白。
  let heldWhileLoading = true;
  return {
    select(state, tab, frozen) {
      // 生效偏好逐字段进依赖：`resolveMobilePreferences` 每轮产新对象，按引用比永远不命中；
      // `mainTab` 取本页的 tab（同 selectMarketsForTab 的覆写）。`satisfies` 钉住字段齐全。
      const { subTabs, sortPreset, strict } = state.preferences;
      const preferenceDeps = { mainTab: tab, subTabs, sortPreset, strict } satisfies Record<
        keyof MarketSelectorPreferences,
        unknown
      >;
      return selectionMemo.read(
        [state.rows, state.isLoading, state.searchQuery, ...Object.values(preferenceDeps)],
        () => {
          heldWhileLoading = state.isLoading;
          return selectMarketsForTab(state, tab);
        },
        frozen && !heldWhileLoading,
      );
    },
  };
}
