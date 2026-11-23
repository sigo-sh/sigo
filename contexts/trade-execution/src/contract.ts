// `@sigla/trade-execution` 的线上契约类型（`.` 与 `/server` 共用；Worker 可达，不含 hook / runtime-registry）。

export type {
  CurrentDelegation,
  Delegation,
  DelegationPhase,
  DelegationStatus,
  DelegationSubmitFailure,
} from "./domain/entities/delegation";
export type {
  AttestedAgentAuthorization,
  BotAgentAuthorization,
} from "./domain/value-objects/agentAuthorization";
export type {
  KillSwitch,
  TradingMode,
  TradingPolicy,
  TradingPolicyDimension,
} from "./domain/entities/tradingPolicy";
export type {
  TradingPolicyView,
  TradingPolicyWriteError,
  TradingUsageView,
} from "./domain/value-objects/write/tradingPolicyProtocol";
export type {
  AutoTradeBudgetError,
  AutoTradeDraft,
} from "./domain/calculators/routine/autoTradeDraft";
export type { RoutineAutoTrade } from "./domain/entities/routineAutoTrade";
export type { WebhookSignalReason } from "./domain/value-objects/write/webhookSignalReasons";
export type { HlOrderIntent, HlOrderQuote } from "./venues/hl/protocol/hlOrderProtocol";
export type {
  HlIsolatedMarginIntent,
  HlIsolatedMarginQuote,
  HlLeverageIntent,
  HlLeverageQuote,
  HlMarginMode,
} from "./venues/hl/protocol/hlPositionSettingsProtocol";
export type {
  HlPositionStop,
  HlPositionTpslIntent,
  HlPositionTpslLegOutcome,
  HlPositionTpslPreview,
  HlPositionTpslReplaced,
  HlPositionTpslReplacedOutcome,
} from "./venues/hl/protocol/hlPositionTpslProtocol";
export type {
  HlCancelIntent,
  HlCancelRow,
  HlCancelTargetOutcome,
  HlCancelTargetStatus,
} from "./venues/hl/protocol/hlCancelProtocol";
export type {
  HlModifyIntent,
  HlModifyTarget,
  HlModifyTargetOutcome,
  HlModifyTargetStatus,
} from "./venues/hl/protocol/hlModifyProtocol";
export type { HlTwapIntent, HlTwapQuote } from "./venues/hl/protocol/hlTwapProtocol";
export type { HlOrdersIntent, HlOrdersLeg } from "./venues/hl/protocol/hlOrdersProtocol";
export type { HlReadToolName } from "./venues/hl/tools/hlToolNames";
export type {
  HlAccountCard,
  HlAccountCardPosition,
  HlCandlesCard,
  HlCardMarket,
  HlCardOrder,
  HlCardPerpTrades,
  HlCardSpotTrades,
  HlCardTwap,
  HlFillsCard,
  HlMarketCard,
  HlMarketsCard,
  HlOrdersCard,
  HlPerformanceCard,
  HlTraderCardUser,
  HlTradersCard,
  HlTradersCardRow,
} from "./venues/hl/tools/hlCards";
export type { HlOrderResult } from "./venues/hl/protocol/hlOrderProtocol";
export type {
  HlCancelErrorCode,
  HlCancelPreview,
  HlCancelTarget,
} from "./venues/hl/protocol/hlCancelProtocol";
export type { HlModifyErrorCode, HlModifyQuoteRow } from "./venues/hl/protocol/hlModifyProtocol";
export type { HlPositionSettingsErrorCode } from "./venues/hl/protocol/hlPositionSettingsProtocol";
export type { HlPositionTpslErrorCode } from "./venues/hl/protocol/hlPositionTpslProtocol";
