// @sigla/market-selector — 交易对选择器语义的 Published Language（ADR-0142）。
// 两壳（web 选择器 / mobile picker sheet + Markets 屏 + 首页预览）共用：各 context 实现 Selector Entry
// 端口（ADR-0179），壳组合后交给这里做分类、筛选、搜索、排序、列模板、偏好。本包不 import 任何 context，
// 不产出显示文本；格式化归壳（ADR-0142 §5）。排序指标是 `number | null`，壳经 `toSelectorMetrics`
// 从读模型 BigNumber 降下来，只用于排序比较（ADR-0151 决策 2）。
export { CRYPTO_SUB_CLASSES, toSelectorMetrics, TRADFI_SUB_CLASSES } from "./facets/selectorFacets";
export type {
  CryptoSubClass,
  OutcomeSelectorFacets,
  PerpSelectorFacets,
  SelectorAssetClass,
  SelectorFacets,
  SelectorListingOrder,
  SelectorMarketKind,
  SelectorMetric,
  SelectorMetrics,
  SelectorMetricSources,
  SpotSelectorFacets,
  TradfiSubClass,
} from "./facets/selectorFacets";
export { isSelectorEntryKind } from "./facets/selectorEntry";
export type { MarketIdentity, MarketLogo } from "./facets/marketIdentity";
export type { SelectorEntries, SelectorEntry } from "./facets/selectorEntry";

export {
  ALL_SUB_TAB,
  columnsForView,
  DEFAULT_SORT_PRESET,
  isMixedView,
  MARKET_SELECTOR_MAIN_TABS,
  MARKET_SELECTOR_SORT_PRESETS,
  MARKET_SELECTOR_SUB_TAB_GROUPS,
  resolveSortPreset,
  showsStrictToggle,
  sortColumnOf,
  sortPresetForColumnClick,
  sortPresetsForView,
} from "./core/views";
export type {
  ColumnTemplateOptions,
  MarketSelectorColumn,
  MarketSelectorMainTab,
  MarketSelectorSortPreset,
  MarketSelectorSubTabGroup,
  MarketSelectorView,
} from "./core/views";
export {
  deriveSubTabs,
  isInMainTab,
  isInSubTab,
  OUTCOME_OTHER_CATEGORY,
  resolveSubTab,
} from "./core/membership";
export type { MembershipOptions } from "./core/membership";
export {
  compareBySortPreset,
  isSearchQuery,
  searchMarkets,
  sortBySortPreset,
} from "./core/ordering";
export { selectMarkets } from "./core/selectMarkets";
export { groupMarketsByKind } from "./core/grouping";
export { MARKET_TOP_MOVER_MODES, selectTopMovers } from "./core/topMovers";
export type { MarketTopMoverMode } from "./core/topMovers";
export type { MarketSelectorSelection, SelectMarketsInput } from "./core/selectMarkets";
export { createIncrementalRows } from "./core/incrementalRows";
export type { IncrementalRowEntry, IncrementalRows } from "./core/incrementalRows";
export { createFrozenDerivation } from "./core/frozenDerivation";
export type { FrozenDerivation } from "./core/frozenDerivation";
export { createSelectorEntryCache } from "./core/selectorEntryCache";
export type { SelectorEntryCache } from "./core/selectorEntryCache";

export {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  normalizeMarketSelectorPreferences,
} from "./preferences/preferencesSchema";
export type {
  MarketSelectorPreferences,
  MarketSelectorSubTabs,
} from "./preferences/preferencesSchema";
export { MARKET_SELECTOR_STORAGE_KEY } from "./preferences/preferencesStorage";
export {
  configureMarketSelectorPreferencesStorage,
  marketSelectorPreferencesSnapshot,
  setMarketSelectorMainTab,
  setMarketSelectorSortPreset,
  setMarketSelectorStrict,
  setMarketSelectorSubTab,
  useMarketSelectorPreferences,
  useMarketSelectorPreferencesHydrated,
} from "./preferences/preferencesStore";
export type { MarketSelectorStorage } from "./storage";
export {
  clearRecentMarkets,
  configureRecentMarketsStorage,
  recordRecentMarket,
  useRecentMarketKeys,
} from "./recent/recentMarketsStore";
