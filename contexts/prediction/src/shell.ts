/**
 * prediction context 的 `/shell` 门：壳（apps/web / apps/mobile）**非渲染代码**与渲染期纯函数的消费面（ADR-0341 §1）。
 * SIG-113 把包根收窄到 §5 形态时，壳在用的 domain 常量 / 校验 / 投影 / 纯函数迁到此处；零消费者的名字直接删。
 */

export { complementPrice, priceToCents, priceHistoryDelta } from "./domain/calculators";

export { projectPredictionCards } from "./domain/calculators/market/predictionCard";

export { projectPredictionCard } from "./domain/calculators/market/predictionCard";

export { projectTrendingView } from "./domain/calculators/browse/trendingView";

export { hotTopicKey } from "./domain/calculators/browse/hotTopics";

export {
  projectHotTopics,
  PREDICTION_HOT_TOPIC_CANDIDATES,
} from "./domain/calculators/browse/hotTopics";

export { shapeHotTopicDto } from "./infrastructure/gamma/fetch/fetchTrendingSurface";

export {
  projectEventDetail,
  projectUpDownDetail,
  projectDetailView,
} from "./domain/calculators/market/eventDetail";

export { groupCommentThreads } from "./domain/calculators/market/commentThreads";

export { projectHolderBadges } from "./application/holderBadges";

export { projectHoldersColumns } from "./domain/calculators/market/holdersColumns";

export { projectHoldersSettlement } from "./domain/calculators/market/holdersSettlement";

export { HOLDER_FETCH_LIMIT, HOLDER_ROWS_COLLAPSED } from "./domain/entities/PredictionHolder";

export { eventTradeRenderKey } from "./domain/calculators/order/eventTradeReconciliation";

export { COMMENT_SORTS, COMMENT_AUDIENCES } from "./domain/value-objects/commentQuery";

export { categoryKeyForEvent } from "./domain/calculators/browse/eventCategory";

export { projectPredictionSearchResult } from "./domain/calculators/browse/predictionSearch";

export {
  DEFAULT_PREDICTION_SEARCH_SORT,
  DEFAULT_PREDICTION_SEARCH_STATUS,
  isPredictionSearchSort,
  isPredictionSearchStatus,
} from "./domain/value-objects/predictionSearchQuery";

export {
  projectMarketLifecycle,
  projectUpDownLifecycle,
  upDownWinnerDirection,
} from "./domain/calculators/market/marketLifecycle";

export { mapGammaEvent } from "./infrastructure/gamma/map/mapGammaEvent";

export { predictionApiLocale } from "./infrastructure/api/predictionApiLocale";

export { projectCryptoSurface, selectLiveMarkets } from "./domain/calculators/browse/cryptoSurface";

export { CRYPTO_MARKET_TYPE_SLUGS, isCryptoFacetSlug } from "./domain/value-objects/cryptoTaxonomy";

export { projectWeatherSurface } from "./domain/calculators/browse/weatherTaxonomy";

export {
  GAME_LEAGUE_SLUGS,
  PREDICTION_SURFACE_REGISTRY,
  isSurfaceKey,
  projectSurface,
} from "./domain/calculators/browse/predictionSurfaceRegistry";

export { isLiveGame, LIVE_FACET_SLUG } from "./domain/calculators/game/liveGame";

export {
  chartTokenIds,
  projectProbabilitySeries,
  probabilityChartMode,
  probabilityAxisMax,
  probabilityAxisTicks,
  probabilityTimeExtent,
  nearestPricePoint,
} from "./domain/calculators/market/probabilitySeries";

export { rtdsSymbolForTicker } from "./domain/value-objects/cryptoPriceSymbol";

export {
  underlyingXDomain,
  underlyingYDomain,
  windowStartMs,
  UNBOUNDED_WINDOW_START_MS,
  UNBOUNDED_WINDOW_END_MS,
} from "./domain/calculators/market/underlyingSeries";

export {
  liveInstanceSlug,
  liveInstanceTargetSlug,
  projectWindowOutcome,
  sliceInstanceChips,
  sliceInstanceMoreMenu,
  sliceInstancePastMenu,
  sliceInstancePills,
} from "./domain/value-objects/seriesWindows";

export { resolveStripViewportOrigin } from "./domain/calculators/browse/stripViewport";

export {
  beatCanaryVerdict,
  beatDelta,
  beatDirection,
  windowOutcome,
} from "./domain/entities/CryptoWindow";

export {
  isAllowedWindowVariant,
  windowVariantForCadence,
} from "./domain/value-objects/cryptoWindowVariant";

export { fetchCryptoWindow } from "./infrastructure/crypto-window/fetchCryptoWindow";

export { eventBySlugQueryOptions } from "./headless/hooks/detail/useEventBySlug";

export { priceHistoryRangeForWindow } from "./infrastructure/clob/priceHistoryQuery";

export { createPolymarketWalletSession } from "./infrastructure/secure-client/polymarketWalletSession";

export {
  reconcileBridgeSelection,
  chainAcceptsSymbol,
} from "./domain/calculators/funding/bridgeSelection";

export { withdrawalDraft } from "./domain/value-objects/withdrawalDraft";

export { sanitizePusdInput } from "./domain/value-objects/pusd";

export {
  evmBridgeChains,
  reconcileBridgeSelectionDraft,
} from "./domain/calculators/funding/bridgeSelection";

export { configurePredictionDeviceStorage } from "./headless/stores/configurePredictionDeviceStorage";

export { projectPredictionPortfolio } from "./application/projectPredictionPortfolio";

export { PredictionPositionsTruncatedError } from "./infrastructure/data-api/fetchPositions";

// —— 两壳共用的展示格式化与一级分类清单（SIG-160，原 web / mobile 各一份 predictionFormat / predictionCategories）——
export {
  MULTI_OUTCOME_LIMIT,
  filterCardsByQuery,
  formatBeatDelta,
  formatCents,
  formatChanceCents,
  formatChancePercent,
  formatChanceValue,
  formatEndDate,
  formatSignedLine,
  formatStartTime,
  formatUnderlyingPrice,
  formatVolume,
  mergeSeriesRows,
  seriesKey,
  splitTopOutcomes,
} from "./headless/format/predictionFormat";
export type { MultiSeriesRow, OutcomeSplit } from "./headless/format/predictionFormat";
export {
  PREDICTION_CATEGORIES,
  PREDICTION_CATEGORY_KEYS,
  TRENDING_CATEGORY_KEY,
  isPredictionCategoryKey,
  registrySurfaceKey,
} from "./headless/format/predictionCategories";
export type {
  CategoryNavKey,
  PredictionCategory,
  PredictionCategoryKey,
} from "./headless/format/predictionCategories";
