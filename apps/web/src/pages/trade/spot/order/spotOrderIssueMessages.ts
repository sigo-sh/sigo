import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { SpotOrderTicketBlocker } from "@sigla/spot";
import { CHASE_ACTIVE_LIMIT, TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";

import { postOnlyCrossingMessages } from "../../postOnlyCrossingMessages";

const TWAP_MAX_DAYS = TWAP_MAX_MINUTES / 24 / 60;
/** HL 现货订单最小名义价值（USDC）；占位名 `min` 与 mobile 同一 msgid。 */
const min = 10;

const twapRunningTimeRange = msg`Running Time must be between ${TWAP_MIN_MINUTES} minutes and ${TWAP_MAX_DAYS} days`;

/** 现货问题 code → 壳级可翻译文案；Record 保证新增 code 时编译期补齐（ADR-0107 Addendum B1）。 */
export const spotOrderIssueMessages: Record<SpotOrderTicketBlocker, MessageDescriptor> = {
  writerNotReady: msg`Trading is not ready.`,
  // 与 perps 未决锁 / `submission.unknown` 回执同句（ADR-0204）：锁住的原因就是那次结果不明。
  unresolvedAttempt: msg`Order result is unknown. Check your open orders and history.`,
  missingSize: msg`Enter an order size`,
  invalidSizeLot: msg`Size precision exceeds this market's lot size`,
  missingPrice: msg`Enter a limit price`,
  invalidPrice: msg`Price precision exceeds this market's tick size`,
  postOnlyCrossesAsk: postOnlyCrossingMessages.ask.inline,
  postOnlyCrossesBid: postOnlyCrossingMessages.bid.inline,
  missingMid: msg`Market price is currently unavailable`,
  insufficientBalance: msg`Insufficient balance`,
  belowMinNotional: msg`Order value is below the minimum of ${min} USDC.`,
  invalidScaleRange: msg`Enter two distinct prices with valid tick precision`,
  invalidScaleOrders: msg`Order count must be between 2 and 1000`,
  invalidScaleSizeSkew: msg`Size Skew must be greater than 0`,
  belowScaleMinNotional: msg`Smallest order must have minimum value of 10 USDC.`,
  // 时长组下单面不印行内报错（SIGLA-908），点下单只聚焦时长组；Record 穷尽要求保留键。
  missingTwapDuration: twapRunningTimeRange,
  invalidTwapDuration: twapRunningTimeRange,
  invalidTwapTrigger: msg`Enter a valid TWAP trigger price`,
  invalidTwapPriceBound: msg`Enter a valid TWAP price bound`,
  belowTwapMinNotional: msg`TWAP order must have minimum value of 100 USDC.`,
  // 逐字对齐官方（2026-10-10 抓取 `app.hyperliquid-testnet.xyz` 缓存的 `en-US` locale 包），
  // 与 perps 同一份 msgid（SIGLA-1315）。
  chaseActiveLimit: msg`Maximum number of active chase orders is ${CHASE_ACTIVE_LIMIT}.`,
  chaseDuplicateSide: msg`A chase order is already active for this market and direction.`,
  chaseDistanceExceeded: msg`Max Chase Distance cannot exceed 5% of the current price.`,
  invalidChaseDistance: msg`Something went wrong with your order.`,
};

/**
 * 主原因 → 提交按钮文案；`null` = 按钮保持默认文案（原因由字段 / 表单反馈呈现）。
 * 对齐官方「余额不足写在按钮上、不置灰」（SIGLA-1092，两站 testnet 2026-10-07 实测）。
 */
export const spotSubmitButtonLabels: Record<SpotOrderTicketBlocker, MessageDescriptor | null> = {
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
 * 主原因 → 点下单被拦时的 error toast；`null` = 只聚焦字段（原因已由行内反馈呈现）。
 * 低于 $10 客户端预拦，toast 用 HL 拒单原文（SIGLA-1092；
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses）；
 * ALO 穿价与 perps 同一份官方文案（SIGLA-1100）；Chase 四类守卫同上（SIGLA-1315）。
 */
export const spotSubmitAttemptToasts: Record<SpotOrderTicketBlocker, MessageDescriptor | null> = {
  writerNotReady: null,
  // 点击即提示去核实（ADR-0204 决策 3）。
  unresolvedAttempt: spotOrderIssueMessages.unresolvedAttempt,
  missingSize: null,
  invalidSizeLot: null,
  missingPrice: null,
  invalidPrice: null,
  postOnlyCrossesAsk: postOnlyCrossingMessages.ask.attemptToast,
  postOnlyCrossesBid: postOnlyCrossingMessages.bid.attemptToast,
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
  chaseActiveLimit: spotOrderIssueMessages.chaseActiveLimit,
  chaseDuplicateSide: spotOrderIssueMessages.chaseDuplicateSide,
  chaseDistanceExceeded: spotOrderIssueMessages.chaseDistanceExceeded,
  invalidChaseDistance: spotOrderIssueMessages.invalidChaseDistance,
};

export function spotOrderIssueText(
  issue: { readonly code: SpotOrderTicketBlocker } | undefined,
  i18n: I18n,
): string | undefined {
  return issue === undefined ? undefined : i18n._(spotOrderIssueMessages[issue.code]);
}
