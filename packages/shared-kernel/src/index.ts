// @sigla/shared-kernel — 无状态、跨 context 通用基座。Published Language 见 ./CONTEXT.md。
export {
  formatCapacityQuote,
  formatInputQuote,
  formatOfficialQuote,
  formatPercent,
  formatRatioPercent,
  percentToRatio,
  ratioToPercent,
  formatSignedPercent,
  formatWireQuote,
  QUOTE_DISPLAY_DECIMALS,
  safeBN,
  safeBNNullable,
  withQuoteSign,
  withThousands,
} from "./money";
export type { Numeric, NumericInput } from "./money";
// 只读榜单 / 返佣面的中立格式化（由 leaderboard / referrals 下沉，ADR-0323 §5）。
export {
  formatOfficialUsd,
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  formatTrimmedPercent,
  valueSignTone,
} from "./money";
export type { ValueSignTone } from "./money";

export { formatChartDate, formatClockTime, formatDate, formatDateTime } from "./datetime";

export {
  DEFAULT_NUMBER_FORMAT,
  isNumberFormat,
  NUMBER_FORMATS,
  numberFormatConfig,
  numberSeparators,
  relocalizeIntlNumber,
} from "./number";
export { centsToUnitPrice, unitPriceToCents } from "./number";
export { formatTruncatedAmount } from "./number";
export type { NumberFormat, NumberSeparators } from "./number";

export { toCsv } from "./csv/toCsv";

export { CONFUSABLE_HOMOGLYPHS, confusableSkeleton } from "./text/confusableSkeleton";

export { ApiConfig } from "./api";

export {
  BUILDER_CONFIG,
  BUILDER_FEE_RATE,
  NetworkConfig,
  hyperUnitTreasuryAddresses,
  spotTokenDisplayName,
  spotTokenLinks,
  sanitizeExternalLink,
} from "./network";
export type {
  Address,
  FundingVendorAuthorizationConfig,
  Network,
  StorageLike,
  SpotTokenLinks,
} from "./network";

export {
  configureLocalKeySetStorage,
  createLocalKeySetStore,
} from "./storage/createLocalKeySetStore";
export type {
  LocalKeySetState,
  LocalKeySetStorage,
  LocalKeySetStore,
} from "./storage/createLocalKeySetStore";

export {
  ADDRESS_REGEX,
  asAddress,
  checksumAddress,
  isValidAddress,
  normalizeAddress,
  shortenAddress,
  shortenHash,
} from "./address";

export { createAbortError, isAbortError } from "./abort";

export { isUlid, newUlid } from "./id";
export type { Ulid } from "./id";

export { withOperationId } from "./command";
export type { IdempotentCommand } from "./command";

export {
  acceptsHlPriceInput,
  acceptsHlSizeInput,
  floorHlSizeToLot,
  formatHlDisplayPrice,
  formatHlPrice,
  formatHlSize,
  hlPriceMaxDecimals,
  hlPriceScaleDecimals,
  isValidHlPriceTick,
  isValidHlSizeLot,
  roundHlPriceTo,
} from "./price";
export type { MarketType } from "./price";

export {
  canonicalizeOutcomeSlug,
  classifyMarket,
  classifyTradeLocator,
  isNotificationCoin,
  NOTIFICATION_COIN_MAX_LENGTH,
  NOTIFICATION_COIN_PATTERN,
  normalizeOutcomeSlugSegment,
  parseSpotLocator,
  stripPerpQuoteSuffix,
} from "./market";
export type { MarketKind, SpotLocatorSyntax, TradeLocator } from "./market";

export { createCryptoCloidGenerator } from "./cloid";
export type { Cloid, CloidGenerator } from "./cloid";

export {
  HL_CANDLE_INTERVALS,
  computeCandleHighLow,
  createCandleFeed,
  intervalToMs,
  isCandleInterval,
  isExplorerTransactionHash,
  mapCandle,
  projectOrderBook,
} from "./market-data";
export type {
  Candle,
  CandleFeed,
  CandleFeedDeps,
  CandleHighLow,
  CandleInterval,
  CandleSnapshotRequest,
  CandleUnsubscribe,
  OrderBookLevel,
  OrderBookProjection,
} from "./market-data";

export {
  ALWAYS_FRESH,
  CoinFeed,
  combineFreshness,
  createRafAppend,
  createRafLatest,
  createSeededTradesFeed,
  defineAccountFeed,
  defineCoinFeed,
  MidsFeed,
  PUBLIC_FEED_GRACE_MS,
  SnapshotFeed,
  wireOpenOrdersReconcile,
  worstFreshness,
} from "./feeds";
export type {
  AccountFeed,
  AccountFeedBatch,
  AccountFeedFallback,
  AccountFeedSpec,
  AccountFeedStatus,
  AppendAccountFeedSpec,
  AllMids,
  AppendCoinFeedSpec,
  CoinFeedOptions,
  FeedDisplayDemand,
  FeedFreshness,
  FeedView,
  FrameSource,
  FreshnessSource,
  LatestCoinFeedSpec,
  IdentifiedTrade,
  MidsState,
  OpenOrderLike,
  OpenOrdersSource,
  RafAppend,
  RafLatest,
  RafLatestOptions,
  ReconcilableSession,
  SeededTradesFeed,
  SeededTradesState,
  SeededTradesStatus,
  SnapshotFeedSpec,
  SubscribeAllMids,
} from "./feeds";

export {
  bindChannels,
  createHlBookGroupingOptions,
  createHlBookGroupingPreferenceKey,
  createHlBookGroupingPreferenceStore,
  createHlOrderBookRegistry,
  createHlBookSource,
  createHlRawBookSource,
  createHlOrderBook,
  HyperliquidTransport,
  SubscriptionQuotaExceeded,
  clearinghouseStateKey,
  spotStateKey,
  staleAfterMs,
  channelCadence,
  HlBookGrouping,
  isHlOrderBookRenderable,
  projectHlBookGroupingStep,
  createHyperliquidRealtime,
  subscribeHyperliquidNotifications,
  subscribeHyperliquidNewFills,
  createExchangeClient,
  createInfoClient,
  createInfoClientRuntime,
  createRawInfoRequester,
  classifyL1ActionFailure,
  classifyUserSignedWriteFailure,
  createL1ActionDispatcher,
  createRawExchangeTransport,
  dispatchUserSignedWrite,
  hasHyperliquidResponseBody,
  isAmbiguousUserSignedWrite,
  isRateLimitRefusal,
  UserSignedWriteError,
  userSignedWriteDisposition,
  L1ActionError,
  parseTwapOrderResponse,
  interpretHlOrderStatus,
  readHlOrderStatuses,
  readRecentTimeRange,
  readTimeRange,
  createTransactionExpiry,
  wsTap,
} from "./hl-acl";
export type {
  ChannelSpec,
  ChannelSubscribe,
  CreateHlBookGroupingOptionsConfig,
  CreateHlBookSourceOptions,
  CreateHlRawBookSourceOptions,
  CreateHlOrderBookOptions,
  ExchangeClientDeps,
  TransactionExpiry,
  HlBookFeedStatus,
  HlBookGroupingOption,
  HlBookGroupingPreferenceStore,
  HlBookGroupingWire,
  HlBookMantissa,
  HlBookMarketDescription,
  HlBookMarketIdentity,
  HlBookMarketPolicy,
  HlBookNSigFigs,
  HlBookSource,
  HlBookSourceObserver,
  HlBookSourceInfo,
  HlBookSourceRequest,
  HlOrderBook,
  HlRawBookSource,
  HlRawBook,
  HlRawBookLevel,
  HlOrderBookRegistry,
  HlOrderBookRenderability,
  HlOrderBookState,
  HlOrderBookStatusView,
  HlOrderStatus,
  HyperliquidRealtime,
  HyperliquidConnectionStatus,
  HyperliquidConnectionStatusSource,
  HyperliquidFillEvent,
  HyperliquidNewFills,
  HyperliquidNotification,
  InfoClientRuntime,
  InfoTransportHealth,
  InfoTransportHealthSource,
  L1ActionDispatcher,
  L1ActionDispatcherDeps,
  L1ActionDispatchOptions,
  L1ActionFailureKind,
  RawExchangeTransport,
  SigningWallet,
  OnlineSignal,
  OpenSubscription,
  ProjectedHlBookGroupingOption,
  RawErrorHandler,
  RawHandler,
  RawInfoRequester,
  RawSubscription,
  RecentTimeRangeRead,
  SharedSubscriptionOptions,
  SubscriptionLossOptions,
  TimeRangePage,
  Unsubscribe,
  UserSignedWriteDisposition,
  UserSignedWriteFailureKind,
  WsFrame,
  WsTap,
} from "./hl-acl";
export {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  dataOnlyDemand,
  demandQueryGates,
  IDLE_MARKET_DATA_DEMAND,
} from "./display/marketDataDemand";
export type { MarketDataDemand } from "./display/marketDataDemand";
export { createInputDemand } from "./display/createInputDemand";
export type { InputDemand, InputDemandSource } from "./display/createInputDemand";
export { createDisplayPublisher } from "./display/createDisplayPublisher";
export { createDisplaySubscription } from "./display/createDisplaySubscription";
export type { DisplayPublisher, DisplaySnapshotSource } from "./display/createDisplayPublisher";

export { calculateMaxDrawdownPct } from "./portfolio/calculateMaxDrawdownPct";

// 线上形状守卫（SIG-136 Q2 下沉，两壳与 Worker 共用）。
export { isNullableString, isOneOf, isRecord } from "./guards/wireGuards";
