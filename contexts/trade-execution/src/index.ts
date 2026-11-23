// `@sigla/trade-execution`：`.` 门（ADR-0341）。两壳的 headless hook（委托 / 交易策略 / 交易审批结算，直连 apps/execution，SIG-89）与线上契约类型；常量 / 纯函数走 `/shell`。

// 线上契约类型（与 `contract.ts` 同一份名单，`contract.test.ts` 守同步；`/server` 走 contract.ts，不带 hook）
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

// 客户端（SIG-89）：两壳经 `tradeExecutionRuntimeSlot` 注入所有者会话读取口，hook 直连 apps/execution
export type {
  OwnerCredentialRead,
  OwnerSessionRef,
  RejectedSessionOutcome,
  TradeExecutionRuntime,
} from "./infrastructure/client/tradeExecutionRuntime";
export {
  tradeExecutionRuntimeSlot,
  useTradeExecutionRuntime,
} from "./headless/providers/tradeExecutionRuntimeSlot";
export type {
  DelegationApiFailure,
  DelegationsView,
  SignedAgentApproval,
} from "./infrastructure/client/delegationApi";
export type { TradingPolicyFailure } from "./infrastructure/client/tradingPolicyApi";
export type { RoutineGrantFailure } from "./infrastructure/client/routineGrantApi";
export { useSetRoutineGrant, type RoutineGrantWrite } from "./headless/hooks/useRoutineGrant";
export type { ApprovalAnswerFailure } from "./infrastructure/client/approvalApi";
export type { DelegationApprovalSigner } from "./application/client/activateDelegation";
export type { DelegationPhoneRelay } from "./application/client/delegationOnPhone";
export {
  useActivateDelegation,
  useActivateDelegationOnPhone,
  useDelegationPhoneDecision,
  useDelegations,
  useRevokeDelegation,
  useRevokeDelegationOnPhone,
  type DelegationSignRequestReceipts,
} from "./headless/hooks/useDelegations";
export {
  useSaveTradingPolicy,
  useSetKillSwitch,
  useTradingPolicy,
} from "./headless/hooks/useTradingPolicy";
export { useExecutionApprovalAnswer } from "./headless/hooks/useExecutionApprovalAnswer";

// venue 写确认卡 + 回执卡的读模型类型（SIG-234 从 bot 核心迁来）
export type {
  BatchOrderApprovalCard,
  BatchOrderLegOutcome,
  BatchOrderLegStatus,
  BatchOrderReceiptCard,
  BatchOrderRow,
  BatchOrderStatus,
  BatchOrderTally,
} from "./application/client/cards/batchOrderApprovalModel";
export type {
  CancelApprovalCard,
  CancelApprovalStatus,
  CancelCardRow,
  CancelFailureCode,
  CancelOutcome,
  CancelReceiptCard,
} from "./application/client/cards/cancelApprovalModel";
export type {
  ModifyApprovalCard,
  ModifyApprovalStatus,
  ModifyCardRow,
  ModifyChange,
  ModifyFailureCode,
  ModifyRowDirection,
  ModifyOutcome,
  ModifyReceiptCard,
} from "./application/client/cards/modifyApprovalModel";
export type {
  OrderApprovalCard,
  OrderApprovalStatus,
  OrderFailureCode,
  OrderOutcome,
  OrderReceiptCard,
} from "./application/client/cards/orderApprovalModel";
export type {
  PositionTpslApprovalCard,
  PositionTpslApprovalStatus,
  PositionTpslFailureCode,
  PositionTpslOutcome,
  PositionTpslReceiptCard,
} from "./application/client/cards/positionTpslApprovalModel";
export type {
  SingleActionWriteCard,
  SingleActionWriteFailureCode,
  SingleActionWriteOutcome,
  SingleActionWriteReceiptCard,
  SingleActionWriteStatus,
} from "./application/client/cards/singleActionWriteApprovalModel";
export type { WebhookApprovalHeader } from "./application/client/cards/webhookApprovalModel";
export type { HlThreadCard } from "./venues/hl/cards/hlThreadCards";
