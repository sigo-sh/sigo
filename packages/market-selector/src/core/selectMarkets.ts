/**
 * 选择器一次渲染所需的全部语义：视图、成员、子类、排序、列模板。两壳各自适配出 facets 后调用它，
 * 只负责把结果格式化成 JSX（ADR-0142 §1）。
 */
import type { SelectorFacets } from "../facets/selectorFacets";
import type { MarketSelectorPreferences } from "../preferences/preferencesSchema";
import { deriveSubTabs, isInMainTab, isInSubTab, isSubTabGroup, resolveSubTab } from "./membership";
import { isSearchQuery, searchMarkets, sortBySortPreset } from "./ordering";
import {
  columnsForView,
  isMixedView,
  resolveSortPreset,
  showsStrictToggle,
  sortPresetsForView,
  type ColumnTemplateOptions,
  type MarketSelectorColumn,
  type MarketSelectorSortPreset,
  type MarketSelectorView,
} from "./views";

export interface SelectMarketsInput {
  readonly preferences: MarketSelectorPreferences;
  /** 搜索框原文；trim 后非空即全局搜索态。 */
  readonly searchQuery: string;
  readonly columns?: ColumnTemplateOptions;
}

export interface MarketSelectorSelection<Facets extends SelectorFacets> {
  readonly view: MarketSelectorView;
  /** 当前视图的行，已排序。 */
  readonly rows: ReadonlyArray<Facets>;
  /** 当前一级 tab 可见的子类（`all` 恒在首位）；搜索态与无子类的 tab 为空数组。 */
  readonly subTabs: ReadonlyArray<string>;
  /** 生效子类；搜索态与无子类的 tab 为 `null`。 */
  readonly activeSubTab: string | null;
  /** 生效排序预设（混排视图里偏好为 OI 时回落 volume）。搜索态按相关度排，仍回报偏好对应的生效值供控件高亮。 */
  readonly sortPreset: MarketSelectorSortPreset;
  readonly sortPresets: ReadonlyArray<MarketSelectorSortPreset>;
  readonly columns: ReadonlyArray<MarketSelectorColumn>;
  /** 混排视图：行内显示市场类型徽章（SPOT / 预测）。 */
  readonly showsKindBadge: boolean;
  readonly showsStrictToggle: boolean;
  /** Favorites tab 的常驻计数。 */
  readonly favoritesCount: number;
}

export function selectMarkets<Facets extends SelectorFacets>(
  facets: ReadonlyArray<Facets>,
  input: SelectMarketsInput,
): MarketSelectorSelection<Facets> {
  const { preferences } = input;
  const favoritesCount = facets.filter((candidate) =>
    isInMainTab(candidate, "favorites", { strict: preferences.strict }),
  ).length;
  const searching = isSearchQuery(input.searchQuery);
  const view: MarketSelectorView = searching ? "search" : preferences.mainTab;
  const sortPreset = resolveSortPreset(view, preferences.sortPreset);
  const shared = {
    view,
    sortPreset,
    sortPresets: sortPresetsForView(view),
    columns: columnsForView(view, input.columns),
    showsKindBadge: isMixedView(view),
    showsStrictToggle: showsStrictToggle(view),
    favoritesCount,
  };

  if (searching) {
    return {
      ...shared,
      rows: searchMarkets(facets, input.searchQuery, preferences.strict),
      subTabs: [],
      activeSubTab: null,
    };
  }

  const mainTab = preferences.mainTab;
  const members = facets.filter((candidate) =>
    isInMainTab(candidate, mainTab, { strict: preferences.strict }),
  );
  if (!isSubTabGroup(mainTab)) {
    return {
      ...shared,
      rows: sortBySortPreset(members, sortPreset),
      subTabs: [],
      activeSubTab: null,
    };
  }

  const subTabs = deriveSubTabs(members, mainTab);
  const activeSubTab = resolveSubTab(subTabs, preferences.subTabs[mainTab]);
  return {
    ...shared,
    rows: sortBySortPreset(
      members.filter((candidate) => isInSubTab(candidate, mainTab, activeSubTab)),
      sortPreset,
    ),
    subTabs,
    activeSubTab,
  };
}
