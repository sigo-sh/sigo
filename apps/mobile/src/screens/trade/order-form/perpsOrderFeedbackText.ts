import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type {
  AttachedTpslDirectionRequirement,
  OrderDraftBlocker,
  OrderDraftIssue,
  OrderDraftIssueField,
  PerpsOrderTicketController,
  PerpsSideVerdict,
  TriggerDirectionRequirement,
} from "@sigla/perps";
import { CHASE_ACTIVE_LIMIT } from "@sigla/trading-kernel";

import { twapRunningTimeRangeMessage } from "../twapPresentation";

type DispatchOutcome = ReturnType<PerpsOrderTicketController["dispatch"]>;
export type PerpsOrderInputRejection = Extract<
  DispatchOutcome,
  { readonly status: "rejected" }
>["rejection"];
type PerpsOrderInputRejectionCode = PerpsOrderInputRejection["code"];

const triggerDirectionMessages: Record<TriggerDirectionRequirement, MessageDescriptor> = {
  stopBuyAboveMark: msg`Stop Buy trigger price must be above the mark price`,
  stopSellBelowMark: msg`Stop Sell trigger price must be below the mark price`,
  takeBuyBelowMark: msg`Take Buy trigger price must be below the mark price`,
  takeSellAboveMark: msg`Take Sell trigger price must be above the mark price`,
};

const attachedTpslDirectionMessages: Record<AttachedTpslDirectionRequirement, MessageDescriptor> = {
  tpBuyAboveEntry: msg`Take-profit price must be above the entry price`,
  tpSellBelowEntry: msg`Take-profit price must be below the entry price`,
  slBuyBelowEntry: msg`Stop-loss price must be below the entry price`,
  slSellAboveEntry: msg`Stop-loss price must be above the entry price`,
};

const blockerMessages: Record<
  Exclude<OrderDraftBlocker, "tradingModeNotReady">,
  MessageDescriptor
> = {
  unsupportedTab: msg`This order type is not available yet`,
  missingSize: msg`Enter an order size`,
  invalidSizeLot: msg`Size precision exceeds this market's lot size`,
  missingPrice: msg`Enter a limit price`,
  invalidPrice: msg`Price precision exceeds this market's tick size`,
  postOnlyCrossesAsk: msg`Post-only order price must be lower than the best ask price to avoid immediately matching`,
  postOnlyCrossesBid: msg`Post-only order price must be higher than the best bid price to avoid immediately matching`,
  missingTrigger: msg`Enter a trigger price`,
  invalidTrigger: msg`Trigger price precision exceeds this market's tick size`,
  invalidTriggerDirection: msg`Trigger price is on the wrong side of the mark price`,
  invalidTwapDuration: twapRunningTimeRangeMessage,
  invalidTwapTrigger: msg`Enter a valid TWAP trigger price`,
  invalidTwapPriceBound: msg`Enter a valid TWAP price bound`,
  belowTwapMinNotional: msg`TWAP order must have minimum value of 100 USDC.`,
  invalidScaleRange: msg`Enter positive prices with valid tick precision`,
  invalidScaleOrders: msg`Order count must be at least 2`,
  invalidScaleSizeSkew: msg`Size Skew must be greater than 0`,
  belowScaleMinNotional: msg`Smallest order must have minimum value of 10 USDC.`,
  missingTrailingRetracement: msg`Enter a retracement`,
  invalidTrailingRetracement: msg`Enter a positive retracement with at most 4 decimal places`,
  missingTrailingActivationPrice: msg`Enter an activation price`,
  invalidTrailingActivationPrice: msg`Activation price precision exceeds this market's tick size`,
  missingMid: msg`Market price is currently unavailable`,
  missingAttachedTpsl: msg`Enter at least one take-profit or stop-loss value`,
  invalidAttachedTp: msg`Enter a valid take-profit price`,
  invalidAttachedSl: msg`Enter a valid stop-loss price`,
  attachedTpslSizeTooSmall: msg`Order size is too small for take-profit or stop-loss`,
  attachedTpslReduceOnly: msg`Attached take-profit or stop-loss cannot be reduce-only`,
  attachedTpslUnsupportedTab: msg`Attached take-profit or stop-loss is unavailable for this order type`,
  // 逐字对齐官方（2026-10-10 抓取 `app.hyperliquid-testnet.xyz` 缓存的 `en-US` locale 包），
  // 与 web 同一份 msgid（SIGLA-1315）。mobile 的点击期 toast 直接复用这份行内文案。
  chaseActiveLimit: msg`Maximum number of active chase orders is ${CHASE_ACTIVE_LIMIT}.`,
  chaseDuplicateSide: msg`A chase order is already active for this market and direction.`,
  chaseDistanceExceeded: msg`Max Chase Distance cannot exceed 5% of the current price.`,
  invalidChaseDistance: msg`Something went wrong with your order.`,
  insufficientMargin: msg`Not Enough Margin`,
  exceedsMaxPosition: msg`Exceeds Max Position`,
  reduceOnlyTooLarge: msg`Reduce-only size exceeds your position`,
  // 与 `submission.unknown` 回执同句（ADR-0204）：锁住的原因就是那次结果不明。
  unresolvedAttempt: msg`Order result is unknown. Check your open orders and history.`,
};

const inputRejectionMessages: Record<PerpsOrderInputRejectionCode, MessageDescriptor> = {
  invalidPricePrecision: msg`Price precision exceeds this market's tick size`,
  invalidSizePrecision: msg`Size precision exceeds this market's lot size`,
  invalidTpslAmount: msg`Enter valid take-profit and stop-loss values`,
  invalidScaleOrderCount: msg`Total orders must be a whole number from 1 to 100`,
  invalidScaleSizeSkew: msg`Size skew must be at most 100 with up to 2 decimals`,
};

function isTriggerDirectionRequirement(value: string): value is TriggerDirectionRequirement {
  return Object.hasOwn(triggerDirectionMessages, value);
}

function isAttachedTpslDirectionRequirement(
  value: string,
): value is AttachedTpslDirectionRequirement {
  return Object.hasOwn(attachedTpslDirectionMessages, value);
}

/** 一条问题 → 文案（提交尝试的 toast 与字段旁红字共用）；条件单错方向优先用结构化修正要求。 */
export function perpsOrderIssueText(issue: OrderDraftIssue, i18n: I18n): string {
  if (issue.code === "tradingModeNotReady") return "";
  const requirement = issue.params?.["requirement"];
  if (requirement !== undefined && isTriggerDirectionRequirement(requirement)) {
    return i18n._(triggerDirectionMessages[requirement]);
  }
  if (requirement !== undefined && isAttachedTpslDirectionRequirement(requirement)) {
    return i18n._(attachedTpslDirectionMessages[requirement]);
  }
  return i18n._(blockerMessages[issue.code]);
}

/** 逐字段内联错误文案：读已经过提交尝试门控的字段反馈。 */
export function perpsOrderFieldIssueText(
  verdict: PerpsSideVerdict,
  field: OrderDraftIssueField,
  i18n: I18n,
): string | undefined {
  const issue = verdict.feedback.get(field);
  return issue === undefined ? undefined : perpsOrderIssueText(issue, i18n);
}

export function perpsOrderInputRejectionText(
  rejection: PerpsOrderInputRejection,
  i18n: I18n,
): string {
  return i18n._(inputRejectionMessages[rejection.code]);
}
