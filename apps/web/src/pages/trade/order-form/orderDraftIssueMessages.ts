import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type {
  AttachedTpslDirectionRequirement,
  OrderDraftBlocker,
  OrderDraftIssue,
  TriggerDirectionRequirement,
} from "@sigla/perps";
import { CHASE_ACTIVE_LIMIT, TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";

import { postOnlyCrossingMessages } from "../postOnlyCrossingMessages";

const TWAP_MAX_DAYS = TWAP_MAX_MINUTES / 24 / 60;

const triggerDirectionMessages: Record<TriggerDirectionRequirement, MessageDescriptor> = {
  stopBuyAboveMark: msg`Stop Buy trigger price must be above the mark price`,
  stopSellBelowMark: msg`Stop Sell trigger price must be below the mark price`,
  takeBuyBelowMark: msg`Take Buy trigger price must be below the mark price`,
  takeSellAboveMark: msg`Take Sell trigger price must be above the mark price`,
};

function isTriggerDirectionRequirement(value: string): value is TriggerDirectionRequirement {
  return Object.hasOwn(triggerDirectionMessages, value);
}

const attachedTpslDirectionMessages: Record<AttachedTpslDirectionRequirement, MessageDescriptor> = {
  tpBuyAboveEntry: msg`Take-profit price must be above the entry price`,
  tpSellBelowEntry: msg`Take-profit price must be below the entry price`,
  slBuyBelowEntry: msg`Stop-loss price must be below the entry price`,
  slSellAboveEntry: msg`Stop-loss price must be above the entry price`,
};

function isAttachedTpslDirectionRequirement(
  value: string,
): value is AttachedTpslDirectionRequirement {
  return Object.hasOwn(attachedTpslDirectionMessages, value);
}

/** Application issue code → 壳级可翻译文案；Record 保证新增 blocker 时编译期补齐。 */
export const orderDraftIssueMessages: Record<
  Exclude<OrderDraftBlocker, "tradingModeNotReady">,
  MessageDescriptor
> = {
  unsupportedTab: msg`This order type is not available yet`,
  missingSize: msg`Enter an order size`,
  invalidSizeLot: msg`Size precision exceeds this market's lot size`,
  missingPrice: msg`Enter a limit price`,
  invalidPrice: msg`Price precision exceeds this market's tick size`,
  postOnlyCrossesAsk: postOnlyCrossingMessages.ask.inline,
  postOnlyCrossesBid: postOnlyCrossingMessages.bid.inline,
  missingTrigger: msg`Enter a trigger price`,
  invalidTrigger: msg`Trigger price precision exceeds this market's tick size`,
  invalidTriggerDirection: msg`Trigger price is on the wrong side of the mark price`,
  // 非法时长下单面不印此句（SIGLA-908），点下单只聚焦时长组（Addendum B3）；Record 穷尽要求保留该键。
  invalidTwapDuration: msg`Running Time must be between ${TWAP_MIN_MINUTES} minutes and ${TWAP_MAX_DAYS} days`,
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
  // 逐字对齐官方（2026-10-10 抓取 `app.hyperliquid-testnet.xyz` 缓存的 `en-US` locale 包）：
  // `chase.max.active` / `chase.already.active` / `chase.distance.too.large` / `something.wrong.with.order`。
  chaseActiveLimit: msg`Maximum number of active chase orders is ${CHASE_ACTIVE_LIMIT}.`,
  chaseDuplicateSide: msg`A chase order is already active for this market and direction.`,
  chaseDistanceExceeded: msg`Max Chase Distance cannot exceed 5% of the current price.`,
  invalidChaseDistance: msg`Something went wrong with your order.`,
  insufficientMargin: msg`Not Enough Margin`,
  exceedsMaxPosition: msg`Order size exceeds the max position at your current leverage.`,
  reduceOnlyTooLarge: msg`Reduce-only size exceeds your position`,
  // 与 `submission.unknown` 回执同句（ADR-0204）：锁住的原因就是那次结果不明。
  unresolvedAttempt: msg`Order result is unknown. Check your open orders and history.`,
};

/** 一条问题 → 文案；条件单错方向优先用内核发布的结构化修正要求。 */
export function orderDraftIssueText(issue: OrderDraftIssue, i18n: I18n): string {
  if (issue.code === "tradingModeNotReady") return "";
  const requirement = issue.params?.["requirement"];
  if (requirement !== undefined && isTriggerDirectionRequirement(requirement)) {
    return i18n._(triggerDirectionMessages[requirement]);
  }
  if (requirement !== undefined && isAttachedTpslDirectionRequirement(requirement)) {
    return i18n._(attachedTpslDirectionMessages[requirement]);
  }
  return i18n._(orderDraftIssueMessages[issue.code]);
}

/**
 * 主原因 → 提交按钮文案；`null` = 按钮保持默认文案（原因由字段 / 表单反馈呈现）。
 * 对齐官方「预校验写在按钮文案上」只覆盖数量超限类（SIGLA-724 / SIGLA-1091）。
 */
export const orderSubmitButtonLabels: Record<OrderDraftBlocker, MessageDescriptor | null> = {
  unsupportedTab: null,
  missingSize: null,
  invalidSizeLot: null,
  missingPrice: null,
  invalidPrice: null,
  postOnlyCrossesAsk: null,
  postOnlyCrossesBid: null,
  missingTrigger: null,
  invalidTrigger: null,
  invalidTriggerDirection: null,
  invalidTwapDuration: null,
  invalidTwapTrigger: null,
  invalidTwapPriceBound: null,
  belowTwapMinNotional: null,
  invalidScaleRange: null,
  invalidScaleOrders: null,
  invalidScaleSizeSkew: null,
  belowScaleMinNotional: null,
  missingTrailingRetracement: null,
  invalidTrailingRetracement: null,
  missingTrailingActivationPrice: null,
  invalidTrailingActivationPrice: null,
  missingMid: null,
  tradingModeNotReady: null,
  missingAttachedTpsl: null,
  invalidAttachedTp: null,
  invalidAttachedSl: null,
  attachedTpslSizeTooSmall: null,
  attachedTpslReduceOnly: null,
  attachedTpslUnsupportedTab: null,
  chaseActiveLimit: null,
  chaseDuplicateSide: null,
  chaseDistanceExceeded: null,
  invalidChaseDistance: null,
  insufficientMargin: msg`Not Enough Margin`,
  exceedsMaxPosition: msg`Exceeds Max Position`,
  reduceOnlyTooLarge: msg`Reduce Only Too Large`,
  unresolvedAttempt: null,
};

/**
 * 主原因 → 点下单被拦时的 error toast；`null` = 只聚焦字段（原因已由行内反馈呈现）。
 * 对齐官方「点 Place Order 即 toast 拦截」：ALO 穿价（SIGLA-1073，两站 2026-10-07 实测文案）+
 * Chase 四类守卫（SIGLA-1315，官方点击期一律 toast，文案与行内同句）。
 */
export const orderSubmitAttemptToasts: Record<OrderDraftBlocker, MessageDescriptor | null> = {
  unsupportedTab: null,
  missingSize: null,
  invalidSizeLot: null,
  missingPrice: null,
  invalidPrice: null,
  postOnlyCrossesAsk: postOnlyCrossingMessages.ask.attemptToast,
  postOnlyCrossesBid: postOnlyCrossingMessages.bid.attemptToast,
  missingTrigger: null,
  invalidTrigger: null,
  invalidTriggerDirection: null,
  invalidTwapDuration: null,
  invalidTwapTrigger: null,
  invalidTwapPriceBound: null,
  belowTwapMinNotional: null,
  invalidScaleRange: null,
  invalidScaleOrders: null,
  invalidScaleSizeSkew: null,
  belowScaleMinNotional: null,
  missingTrailingRetracement: null,
  invalidTrailingRetracement: null,
  missingTrailingActivationPrice: null,
  invalidTrailingActivationPrice: null,
  missingMid: null,
  tradingModeNotReady: null,
  missingAttachedTpsl: null,
  invalidAttachedTp: null,
  invalidAttachedSl: null,
  attachedTpslSizeTooSmall: null,
  attachedTpslReduceOnly: null,
  attachedTpslUnsupportedTab: null,
  chaseActiveLimit: orderDraftIssueMessages.chaseActiveLimit,
  chaseDuplicateSide: orderDraftIssueMessages.chaseDuplicateSide,
  chaseDistanceExceeded: orderDraftIssueMessages.chaseDistanceExceeded,
  invalidChaseDistance: orderDraftIssueMessages.invalidChaseDistance,
  insufficientMargin: null,
  exceedsMaxPosition: null,
  reduceOnlyTooLarge: null,
  // 点击即提示去核实（ADR-0204 决策 3）。
  unresolvedAttempt: orderDraftIssueMessages.unresolvedAttempt,
};
