/**
 * @sigla/trading-kernel — 交易面专用机制（ADR-0113 / ADR-0323 §1）：下单票 · chase · TWAP · 滑点。
 * 依赖方向 trading-kernel → shared-kernel，反向禁止；准入由 `arch:kernel-admission` 机检。
 */
export {
  acceptsScaleSizeSkewInput,
  acceptsScaleTotalOrdersInput,
  connectOrderTicketPreferences,
  createOrderTicketReducer,
  formatFeeRatePercent,
  formatMakerFeePercent,
  OrderTicketRuntime,
  postOnlyCrossedSide,
  presentSideVerdict,
  priceSourceAfterOrderTicketIntent,
  requireOrderConfirmation,
  reuseTicketResult,
  SCALE_MAX_ORDERS,
  SCALE_MAX_SIZE_SKEW,
  SCALE_SIZE_SKEW_DECIMALS,
  synchronizeOrderTicketPriceDefault,
} from "./order-ticket";
export type {
  AnyOrderTicketIntent,
  OrderTicketAttemptOf,
  OrderTicketBlockedOutcome,
  OrderTicketControllerOf,
  OrderTicketEditor,
  OrderTicketEditorSlot,
  OrderTicketPlaceOrderOptions,
  OrderTicketPublication,
  OrderTicketResolution,
  OrderTicketResolver,
  OrderTicketRuntimeInput,
  OrderTicketRuntimeIntent,
  OrderTicketRuntimeSpec,
  OrderTicketRuntimeTypes,
  OrderTicketSnapshot,
  OrderTicketSubmissionPhase,
  OrderTicketSubmitOutcomeOf,
  OrderTicketVerdictOf,
  OrderTicketWriteActionInput,
  OrderTicketWriteActionLike,
  OrderTicketWriteGate,
  OrderTicketWriteVerdict,
  WithOrderTicketAttempt,
  OrderTicketPreferencesAdapter,
  OrderTicketPreferencesBinding,
  OrderTicketSizeUnit,
  OrderTicketPriceDefaultInput,
  OrderTicketPriceDefaultPolicy,
  OrderTicketPriceDefaultState,
  OrderTicketPriceSource,
  FooterCell,
  Issue,
  IssueRule,
  IssueRules,
  OrderTicket,
  OrderTicketBooleanFlag,
  OrderTicketDraft,
  OrderTicketExclusiveInvariant,
  OrderTicketIntent,
  OrderTicketReducerConfig,
  OrderTicketResetInvariant,
  OrderTicketSide,
  ResolvedBookLevel,
  ResolvedOrderSizeInput,
  PostOnlyBbo,
  PostOnlyCrossingInput,
  PresentSideVerdictInput,
  RaisedIssue,
  SidePresentation,
  SideVerdict,
  SideVerdictButton,
  SubmitAttempt,
} from "./order-ticket";

export {
  ATTACHED_TPSL_MAX_SLIPPAGE_BPS,
  CLOSE_POSITION_MAX_SLIPPAGE_BPS,
  DEFAULT_MAX_SLIPPAGE_BPS,
  MARKET_TPSL_MAX_SLIPPAGE_BPS,
  MAX_USER_MAX_SLIPPAGE_BPS,
  MIN_USER_MAX_SLIPPAGE_BPS,
  clampMaxSlippageBps,
  effectiveMarketSlippageRate,
  maxSlippageBpsToPercent,
  normalizeMaxSlippagePercentInput,
  percentToMaxSlippageBps,
  POSITION_TPSL_MAX_SLIPPAGE_BPS,
  TRIGGER_MARKET_MAX_SLIPPAGE_BPS,
} from "./slippage";

// TWAP Running Time 值对象 + 子单调度估算（HL 协议事实，perps / spot 共用，ADR-0154 决策 1）
export {
  canonicalTwapRunningTimeFields,
  carryTwapRunningTimeDraft,
  computeTwapSchedule,
  encodeTwapDetails,
  estimateTwapSuborders,
  parseTwapRunningTime,
  resolveTwapAdvanced,
  splitTwapRunningTime,
  TWAP_MAX_MINUTES,
  TWAP_MIN_MINUTES,
  TWAP_MIN_NOTIONAL,
  TWAP_MIN_SUBORDER_NOTIONAL,
  TWAP_SUBORDER_INTERVAL_SECONDS,
  twapSizePerSuborder,
} from "./twap";
export type {
  TwapAdvancedDraft,
  TwapAdvancedResolution,
  TwapAdvancedTickPort,
  TwapAdvancedTrigger,
  TwapOrderDetails,
  TwapRunningTime,
  TwapRunningTimeDraftFields,
  TwapRunningTimeFields,
  TwapRunningTimeParts,
  TwapSchedule,
  TwapSuborderEstimate,
  TwapSuborderSizing,
} from "./twap";

export { ChaseRunner, ChaseStartupUnconfirmedError, chaseOrphanCloidOf } from "./chase/ChaseRunner";
export type {
  ChaseBboSource,
  ChaseClock,
  ChaseLeg,
  ChaseOrderCanceler,
  ChaseOrderSubmitter,
  ChasePlaceOrder,
  ChaseRunnerDeps,
  ChaseSession,
  ChaseSubmitResult,
  ChaseUnknownResolution,
  ChaseUnknownResolver,
  StartChaseInput,
} from "./chase/ChaseRunner";
export type {
  ChaseFailureNotice,
  ChaseFillNotice,
  ChaseFillUpdate,
  ChaseId,
} from "./chase/chaseNotices.types";
export { chaseIdFromCloidParts, decodeChaseCloid, encodeChaseCloid } from "./chase/chaseCloid";
export type { ChaseCloidInput, ChaseCloidMetadata } from "./chase/chaseCloid";
export {
  classifyChaseSubmissionFailure,
  isChaseOrderAlreadyTerminalError,
} from "./chase/chaseFailurePolicy";
export type { ChaseFailureDisposition, ChaseSubmissionFailure } from "./chase/chaseFailurePolicy";
export { decideChasePrice } from "./chase/chasePriceDecision";
export type {
  ChaseBbo,
  ChaseMarket,
  ChasePriceDecision,
  ChasePriceDecisionInput,
  ChaseSide,
} from "./chase/chasePriceDecision";
export {
  convertChaseDistance,
  projectChaseBoundaryPreview,
  resolveChaseBoundary,
} from "./chase/chaseBoundary";
export type {
  ChaseBoundaryInput,
  ChaseBoundaryPreview,
  ChaseBoundaryResult,
  ChaseDistanceConversion,
  ChaseDistanceUnit,
  ConvertChaseDistanceInput,
} from "./chase/chaseBoundary";
export {
  assessChaseStart,
  CHASE_ACTIVE_LIMIT,
  countActiveChaseSessions,
  hasActiveChaseSession,
} from "./chase/chaseStart";
export type {
  AssessChaseStartInput,
  ChaseOrderVars,
  ChaseStartAssessment,
  ChaseStartBlocker,
} from "./chase/chaseStart";
/** HL 拒单原文 → 归一化 + 结构化原因（perps / spot 提交管线与 `./headless` 文案共用）。 */
export { classifyReject, normalizeRejectMessage } from "./reject/orderRejectMessage";
export type { RejectReason } from "./reject/orderRejectMessage";
