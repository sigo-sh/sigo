/**
 * marginAdjustFeedbackText —— perps 逐仓加 / 减保证金**交易写回执 → 本地化文案**（ADR-0311）。分类归
 * `@sigla/perps`，壳只做 code → 文案的穷尽映射。
 * 受理 / 拒绝标题逐字对官方 `Adjusted isolated margin` / `Error adjusting isolated margin`。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import type {
  MarginAdjustFeedbackCode,
  PerpsMarginAdjustReceipt,
} from "../../application/margin/marginAdjustReceipt";

type MarginAdjustMessage = (receipt: PerpsMarginAdjustReceipt, i18n: I18n) => string;

const adjusted: MarginAdjustMessage = (_receipt, i18n) => i18n._(msg`Adjusted isolated margin`);

/** 逐仓保证金回执 code → 文案的穷尽映射：漏一个 code 即编译错误。 */
const MARGIN_ADJUST_RECEIPT_MESSAGES: Record<MarginAdjustFeedbackCode, MarginAdjustMessage> = {
  "marginAdjust.added": adjusted,
  "marginAdjust.removed": adjusted,
  // HL 原因（429 → `Rate limited`）跟在官方标题后。
  "marginAdjust.rejected": (receipt, i18n) => {
    const title = i18n._(msg`Error adjusting isolated margin`);
    const { error } = receipt.params;
    const detail = error ? formatReject(error, i18n).trim() : "";
    return detail === "" ? title : `${title}: ${detail}`;
  },
  "submission.offline": (_receipt, i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": (receipt, i18n) => {
    const { error } = receipt.params;
    return notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n);
  },
  // 可能已生效：只引导核实，刻意不提示重试（重试会把同一 delta 打第二遍）。
  "submission.unknown": (_receipt, i18n) =>
    i18n._(
      msg`We couldn't confirm this margin adjustment. Check the position's margin for the latest value.`,
    ),
  "builder.unapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "agent.invalid": (_receipt, i18n) => i18n._(agentInvalidMessage),
};

/** 逐仓保证金回执 → 本地化 toast 文案。 */
export function formatMarginAdjustFeedback(receipt: PerpsMarginAdjustReceipt, i18n: I18n): string {
  return MARGIN_ADJUST_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
