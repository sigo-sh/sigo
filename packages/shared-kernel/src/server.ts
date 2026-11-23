// Worker 的协议基座门：定向导出，避免根 barrel 的客户端 store 副作用。
export { ADDRESS_REGEX, asAddress, isValidAddress, normalizeAddress } from "./address/Address";
export type { Address } from "./address/Address";
export { NetworkConfig } from "./network/NetworkConfig";
/** Sigla builder fee 费率（策略回测按它计 builder fee，SIGLA-1869）。 */
export { BUILDER_FEE_RATE } from "./network/NetworkConfig";
export type { Network } from "./network/NetworkConfig";
export {
  createExchangeClient,
  createInfoClient,
  createInfoClientOver,
} from "./hl-acl/createClients";
export type { ExchangeClientDeps, InfoRequestTransport } from "./hl-acl/createClients";
/** bot 写管线执行适配器（SIGLA-1832）：`/exchange` 写失败三分 + order 回执逐腿解读，与 App 下单同一语义。 */
export { classifyL1ActionFailure } from "./hl-acl/l1ActionDispatcher";
export type { L1ActionFailureKind } from "./hl-acl/l1ActionDispatcher";
/** SDK 未覆盖的 L1 action 直发出口（ADR-0154）：bot `hl__set_position_tpsl` 的 `trailingStop`（SIGLA-1837）、`hl__place_twap` 的 `twapOrder`（SIGLA-1838）。 */
export { createL1ActionDispatcher, parseTwapOrderResponse } from "./hl-acl/l1ActionDispatcher";
export { interpretHlOrderStatus, readHlOrderStatuses } from "./hl-acl/orderStatus";
export type { HlOrderStatus } from "./hl-acl/orderStatus";
export type { SigningWallet } from "./hl-acl/types";
export { createHyperliquidRealtime } from "./hl-acl/HyperliquidRealtime";
export type { Unsubscribe } from "./hl-acl/HyperliquidTransport";

// context `/server` 门后模块的 kernel 依赖（SIGLA-1651）：只收无模块级副作用的纯叶子文件，
// 一律指到定义文件、不经子目录 barrel——子 barrel 可能顺带挂上客户端 store。
export { createAbortError } from "./abort/abortError";
export { isUlid, newUlid } from "./id/ulid";
export { confusableSkeleton } from "./text/confusableSkeleton";
export type { Ulid } from "./id/ulid";
export { withOperationId } from "./command/idempotentCommand";
export type { IdempotentCommand } from "./command/idempotentCommand";
export { isCloid, type Cloid } from "./cloid/Cloid";
export { readRecentTimeRange, readTimeRange } from "./hl-acl/recentTimeRange";
export type { TimeRangePage } from "./hl-acl/recentTimeRange";
export type { AllMids } from "./feeds/MidsFeed";
export { classifyMarket } from "./market/classifyMarket";
/** outcome slug 段规范化（`@sigla/outcome/server` 的浏览市场投影用，SIGLA-2298）。 */
export { canonicalizeOutcomeSlug, normalizeOutcomeSlugSegment } from "./market/tradeLocatorSyntax";
export {
  isNotificationCoin,
  NOTIFICATION_COIN_MAX_LENGTH,
  NOTIFICATION_COIN_PATTERN,
} from "./market/notificationCoin";
export { mapCandle } from "./market-data/Candle";
export type { Candle, CandleSnapshotRequest } from "./market-data/Candle";
export { isExplorerTransactionHash } from "./market-data/explorerTransactionHash";
export { safeBN, safeBNNullable } from "./money/Money";
export { formatRatioPercent } from "./money/percentDisplay";
export { calculateMaxDrawdownPct } from "./portfolio/calculateMaxDrawdownPct";
export type { Numeric, NumericInput } from "./money/Money";
export { spotTokenDisplayName } from "./network/spotTokenDisplayName";
export { withThousands } from "./number/numberFormat";
export {
  acceptsHlPriceInput,
  acceptsHlSizeInput,
  floorHlSizeToLot,
  formatHlDisplayPrice,
  formatHlPrice,
  formatHlSize,
  hlPriceScaleDecimals,
  isValidHlPriceTick,
  isValidHlSizeLot,
  roundHlPriceTo,
} from "./price/HyperliquidPriceFormat";

// 跨 context 共用的通用原语（SIG-136 Q2，无领域不变量）：线上形状守卫、规范十进制串 schema、base64url。
export { isNullableString, isOneOf, isRecord } from "./guards/wireGuards";
export {
  DECIMAL_PATTERN,
  DecimalStringSchema,
  decimalInRange,
  PositiveDecimalSchema,
} from "./decimal/decimalString";
export { fromBase64Url, fromCanonicalBase64Url, toBase64Url } from "./encoding/base64url";

// KEK 钥匙圈原语（SIG-87，SIG-78 未决 1）：bot 的凭证信封与 trade-execution 的委托 key 托管共用。
export { CredentialKekError, kekMaterial, parseKek } from "./crypto/kekRing";
export type { Kek, KekRing } from "./crypto/kekRing";
// 凭证信封（BYOK 模型凭证 + 连接 secret 共用，ADR-0188 §2.3；model-access 与 connectors 两个非交易 context 值消费）
export {
  openEnvelope,
  openSealedKey,
  rewrapEnvelope,
  rewrapSealedKey,
  sealApiKey,
  sealEnvelope,
} from "./crypto/credentialEnvelope";
export type { EnvelopePurpose, SealedApiKey } from "./crypto/credentialEnvelope";
