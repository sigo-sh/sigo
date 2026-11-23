import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { OutcomePlaceOrderBlocker } from "@sigla/outcome";

/** 文案随下单面形态变的那几格（买卖 / 市场最小名义价值）。 */
interface OutcomeButtonLabelContext {
  readonly side: "buy" | "sell";
  readonly minNotional: number;
}

/**
 * 主原因 → 提交按钮文案（ADR-0107 Addendum B1）；`null` = 按钮保持默认文案（原因只由字段红框呈现）。
 * Record 穷举——内核新增 code 时编译期补齐。优先级归内核，下单表单与快捷单读同一个 `reason`。
 */
const outcomeOrderButtonLabels: Record<
  OutcomePlaceOrderBlocker,
  (context: OutcomeButtonLabelContext) => MessageDescriptor | null
> = {
  unresolvedAttempt: () => msg`Order result unknown`,
  writerNotReady: () => msg`Trading is not ready.`,
  missingMid: () => msg`No quote available`,
  missingSize: () => msg`Enter size`,
  missingPrice: () => msg`Enter price`,
  invalidSizeLot: () => null,
  invalidPrice: () => null,
  insufficientBalance: ({ side }) =>
    side === "buy" ? msg`Insufficient balance` : msg`Insufficient shares`,
  // 非标识符插值 ⇒ 占位名为位置参数 `{0}`，沿用既有 msgid「Min {0}」的译文。
  belowMinNotional: ({ minNotional }) => msg`Min ${String(minNotional)}`,
};

export function outcomeOrderButtonLabel(
  reason: { readonly code: OutcomePlaceOrderBlocker } | null,
  context: OutcomeButtonLabelContext,
  i18n: I18n,
): string | null {
  if (reason === null) return null;
  const label = outcomeOrderButtonLabels[reason.code](context);
  return label === null ? null : i18n._(label);
}
