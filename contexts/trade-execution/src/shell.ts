// `@sigla/trade-execution/shell`：两壳非渲染代码消费的门（ADR-0341 §1）。React-free 的常量 / 纯函数；类型走 `.` 门。

export {
  CONNECTION_DEEP_LINK_TARGET,
  currentDelegation,
  DELEGATION_DEEP_LINK_TARGET,
} from "./domain/entities/delegation";

export {
  DEFAULT_TRADING_POLICY,
  loosenedDimensions,
  TRADING_MODES,
  TRADING_POLICY_BOUNDS,
} from "./domain/entities/tradingPolicy";

export {
  autoTradeBudgetError,
  autoTradeDraftOf,
  autoTradeOf,
} from "./domain/calculators/routine/autoTradeDraft";

export { ROUTINE_AUTO_TRADE_BUDGET_BOUNDS } from "./domain/entities/routineAutoTrade";

export { VENUE_WRITE_APPROVAL_TTL_MS } from "./domain/value-objects/write/venueWriteApprovalTtl";

export {
  HL_CLOSE_POSITION_TOOL,
  HL_ORDER_TOOLS,
  HL_PLACE_ORDER_TOOL,
} from "./venues/hl/protocol/hlOrderProtocol";

export { HL_CANCEL_ORDERS_TOOL } from "./venues/hl/protocol/hlCancelProtocol";

export {
  HL_ADJUST_ISOLATED_MARGIN_TOOL,
  HL_SET_LEVERAGE_TOOL,
} from "./venues/hl/protocol/hlPositionSettingsProtocol";

export { HL_SET_POSITION_TPSL_TOOL } from "./venues/hl/protocol/hlPositionTpslProtocol";

export { HL_MODIFY_ORDER_TOOL } from "./venues/hl/protocol/hlModifyProtocol";

export { HL_PLACE_TWAP_TOOL } from "./venues/hl/protocol/hlTwapProtocol";

export { HL_PLACE_ORDERS_TOOL } from "./venues/hl/protocol/hlOrdersProtocol";

export { HL_READ_TOOL_NAMES } from "./venues/hl/tools/hlToolNames";

export { HL_CANDLE_INTERVALS, HL_PERFORMANCE_RANGES } from "./venues/hl/tools/hlCards";

export {
  DELEGATION_END_REASONS,
  DELEGATION_STATUSES,
  DELEGATION_SUBMIT_FAILURES,
} from "./domain/entities/delegation";

export { AGENT_AUTHORIZATION_KINDS } from "./domain/value-objects/agentAuthorization";

export { VENUES } from "./domain/value-objects/venue";

export { WEBHOOK_SIGNAL_REASONS } from "./domain/value-objects/write/webhookSignalReasons";

export { HL_ORDER_ERROR_CODES } from "./venues/hl/protocol/hlOrderProtocol";

export { HL_CANCEL_TARGET_STATUSES } from "./venues/hl/protocol/hlCancelProtocol";

export { HL_MODIFY_TARGET_STATUSES } from "./venues/hl/protocol/hlModifyProtocol";

export { HL_TPSL_REPLACED_STATUSES } from "./venues/hl/protocol/hlPositionTpslProtocol";

export { LEADERBOARD_METRICS, LEADERBOARD_WINDOWS } from "./venues/hl/tools/hlLeaderboard";

// 客户端错误类与手机待签请求解码（SIG-89：委托 / 交易策略 / 交易审批的客户端从 bot 搬来）
export { DelegationError } from "./infrastructure/client/delegationApi";
export { TradingPolicyError } from "./infrastructure/client/tradingPolicyApi";
export { delegationRequestFor } from "./application/client/delegationOnPhone";
// 客户端错误类放 `/shell`（`.` 门不放值导出，ADR-0323 §5）：bot 的 headless 用 `instanceof` 判别
export { ApprovalAnswerError } from "./infrastructure/client/approvalApi";
export { RoutineGrantError } from "./infrastructure/client/routineGrantApi";

// venue 写确认卡 + 回执卡的读模型（SIG-234 从 bot 核心迁来：卡由持有 venue 写的 context 发布，两壳按 tool 分派渲染）
export {
  batchOrderApprovalsOf,
  batchOrderReceiptCardsOf,
} from "./application/client/cards/batchOrderApprovalModel";
export {
  cancelApprovalsOf,
  cancelReceiptCardsOf,
} from "./application/client/cards/cancelApprovalModel";
export {
  modifyApprovalsOf,
  modifyReceiptCardsOf,
} from "./application/client/cards/modifyApprovalModel";
export {
  orderApprovalsOf,
  orderReceiptCardsOf,
} from "./application/client/cards/orderApprovalModel";
export {
  positionTpslApprovalsOf,
  positionTpslReceiptCardsOf,
} from "./application/client/cards/positionTpslApprovalModel";
export {
  singleActionWriteApprovalsOf,
  singleActionWriteReceiptCardsOf,
} from "./application/client/cards/singleActionWriteApprovalModel";

// HL 读 tool 的线程卡片登记与市场显示名（SIG-234：两壳按 kind 分派）
export { HL_THREAD_CARD_KINDS, hlCardMarketLabel } from "./venues/hl/cards/hlThreadCards";
