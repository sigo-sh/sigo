/**
 * `@sigla/trading-kernel/headless` —— 交易集共享的 lingui 纯函数文案（ADR-0343）。
 * 无 React、无订阅：给 perps / spot / outcome 各自 `headless/` 的回执文案组合，也经各 context 的 `/shell` 门给壳。
 */
export { feeRateInfoText } from "./feeRateInfoText";
export {
  agentInvalidMessage,
  ALL_ORDERS_CANCELED,
  builderFeeRevokedMessage,
  CANCELING_ALL_ORDERS,
  CANCELING_ORDER,
  CHASE_ORDER_PLACED,
  filledMessage,
  formatReject,
  formatWriteError,
  LIMIT_ORDER_PLACED,
  notSentMessage,
  ORDER_CANCELED,
  orderSubmittedMessage,
  SUBMISSION_OFFLINE,
  SUBMISSION_PARTIAL,
  SUBMISSION_UNKNOWN,
  TICKET_BLOCKED,
  TWAP_ORDER_SENT,
} from "./writeFeedbackText";
