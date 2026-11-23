import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { SpotOrderTicketBlocker, SpotPlaceOrderAction } from "@sigla/spot";
import { CHASE_ACTIVE_LIMIT } from "@sigla/trading-kernel";

import { twapRunningTimeRangeMessage } from "../twapPresentation";

/** HL 现货订单最小名义价值（USDC）；占位名 `min` 与 web 同一 msgid。 */
const min = 10;

/** 现货问题 code → 壳级可翻译文案；Record 保证新增 code 时编译期补齐（ADR-0107 Addendum B1）。 */
const spotOrderIssueMessages: Record<SpotOrderTicketBlocker, MessageDescriptor> = {
  writerNotReady: msg`Trading is not ready.`,
  // 与 perps 未决锁 / `submission.unknown` 回执同句（ADR-0204）：锁住的原因就是那次结果不明。
  unresolvedAttempt: msg`Order result is unknown. Check your open orders and history.`,
  missingSize: msg`Enter an order size`,
  invalidSizeLot: msg`Size precision exceeds this market's lot size`,
  missingPrice: msg`Enter a limit price`,
  invalidPrice: msg`Price precision exceeds this market's tick size`,
  postOnlyCrossesAsk: msg`Post-only buy price must be lower than the best ask price`,
  postOnlyCrossesBid: msg`Post-only sell price must be higher than the best bid price`,
  missingMid: msg`Market price is currently unavailable`,
  insufficientBalance: msg`Insufficient balance`,
  belowMinNotional: msg`Order value is below the minimum of ${min} USDC.`,
  invalidScaleRange: msg`Enter two distinct prices with valid tick precision`,
  invalidScaleOrders: msg`Order count must be between 2 and 1000`,
  invalidScaleSizeSkew: msg`Size Skew must be greater than 0`,
  belowScaleMinNotional: msg`Smallest order must have minimum value of 10 USDC.`,
  missingTwapDuration: twapRunningTimeRangeMessage,
  invalidTwapDuration: twapRunningTimeRangeMessage,
  invalidTwapTrigger: msg`Enter a valid TWAP trigger price`,
  invalidTwapPriceBound: msg`Enter a valid TWAP price bound`,
  belowTwapMinNotional: msg`TWAP order must have minimum value of 100 USDC.`,
  // 逐字对齐官方（2026-10-10 抓取 `app.hyperliquid-testnet.xyz` 缓存的 `en-US` locale 包），
  // 与 web / perps 同一份 msgid（SIGLA-1315）。
  chaseActiveLimit: msg`Maximum number of active chase orders is ${CHASE_ACTIVE_LIMIT}.`,
  chaseDuplicateSide: msg`A chase order is already active for this market and direction.`,
  chaseDistanceExceeded: msg`Max Chase Distance cannot exceed 5% of the current price.`,
  invalidChaseDistance: msg`Something went wrong with your order.`,
};

/**
 * 主原因 → 提交按钮文案；`null` = 按钮保持默认文案。与 web 同表同 msgid：
 * 余额不足写在按钮上、不置灰（SIGLA-1092，对齐官方 `Insufficient Balance`）。
 */
const spotSubmitButtonLabels: Record<SpotOrderTicketBlocker, MessageDescriptor | null> = {
  writerNotReady: null,
  unresolvedAttempt: null,
  missingSize: null,
  invalidSizeLot: null,
  missingPrice: null,
  invalidPrice: null,
  postOnlyCrossesAsk: null,
  postOnlyCrossesBid: null,
  missingMid: null,
  insufficientBalance: msg`Insufficient Balance`,
  belowMinNotional: null,
  invalidScaleRange: null,
  invalidScaleOrders: null,
  invalidScaleSizeSkew: null,
  belowScaleMinNotional: null,
  missingTwapDuration: null,
  invalidTwapDuration: null,
  invalidTwapTrigger: null,
  invalidTwapPriceBound: null,
  belowTwapMinNotional: null,
  chaseActiveLimit: null,
  chaseDuplicateSide: null,
  chaseDistanceExceeded: null,
  invalidChaseDistance: null,
};

/**
 * 主原因 → 点下单被拦时的 toast 覆写；`null` = 用该问题的行内文案。低于 $10 用 HL 拒单原文，
 * 与 web 一致（SIGLA-1092；https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses）。
 */
const spotSubmitAttemptToasts: Record<SpotOrderTicketBlocker, MessageDescriptor | null> = {
  writerNotReady: null,
  unresolvedAttempt: null,
  missingSize: null,
  invalidSizeLot: null,
  missingPrice: null,
  invalidPrice: null,
  postOnlyCrossesAsk: null,
  postOnlyCrossesBid: null,
  missingMid: null,
  insufficientBalance: null,
  belowMinNotional: msg`Order must have minimum value of ${min} USDC.`,
  invalidScaleRange: null,
  invalidScaleOrders: null,
  invalidScaleSizeSkew: null,
  belowScaleMinNotional: null,
  missingTwapDuration: null,
  invalidTwapDuration: null,
  invalidTwapTrigger: null,
  invalidTwapPriceBound: null,
  belowTwapMinNotional: null,
  chaseActiveLimit: null,
  chaseDuplicateSide: null,
  chaseDistanceExceeded: null,
  invalidChaseDistance: null,
};

/** 按钮上该写的主原因；无主原因或该原因不上按钮 → null（壳用默认文案）。 */
export function spotSubmitButtonLabel(
  reason: SpotOrderTicketBlocker | null,
  i18n: I18n,
): string | null {
  const label = reason === null ? null : spotSubmitButtonLabels[reason];
  return label === null ? null : i18n._(label);
}

/** 点下单被拦时 toast 的文案：有覆写用覆写，否则用行内同款。 */
export function spotSubmitAttemptText(
  issue: { readonly code: SpotOrderTicketBlocker },
  i18n: I18n,
): string {
  const toast = spotSubmitAttemptToasts[issue.code];
  return toast === null ? spotOrderIssueText(issue, i18n) : i18n._(toast);
}

export function spotOrderIssueText(
  issue: { readonly code: SpotOrderTicketBlocker },
  i18n: I18n,
): string {
  return i18n._(spotOrderIssueMessages[issue.code]);
}

export function spotOrderBlockReasonText(
  reason: SpotPlaceOrderAction["reason"],
  i18n: I18n,
): string | null {
  if (reason?.kind === "gate") {
    switch (reason.gate) {
      case "NotReady":
        return i18n._(msg`Sign in to trade spot.`);
      case "NeedsEnableTrading":
        return i18n._(msg`Enable trading to place spot orders.`);
      case "Resolving":
        return i18n._(msg`Checking trading readiness…`);
      case "WrongRole":
        return i18n._(msg`This account role cannot place orders.`);
      case "Ready":
        return null;
    }
  }
  return reason?.kind === "action" ? spotOrderIssueText(reason.reason.issue, i18n) : null;
}
