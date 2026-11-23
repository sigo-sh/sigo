// Outcome 下单面的文案词汇：内核发布的主原因 / 回执分类 → 本地化文案（ADR-0059 描述符上推壳层）。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type {
  OutcomeOrderFeedbackCode,
  OutcomeOrderReceipt,
  OutcomePlaceOrderBlocker,
} from "@sigla/outcome";
import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

/** 文案随下单面形态变的那几格（买卖 / 市场最小名义价值）。 */
interface BlockerLabelContext {
  readonly side: "buy" | "sell";
  readonly minNotional: number;
}

/**
 * 主原因 → 提交按钮文案（ADR-0107 Addendum B1）；`null` = 按钮保持默认文案（原因只由字段红框呈现）。
 * Record 穷举——内核新增 code 时编译期补齐。优先级归内核，壳只翻译。
 */
const BLOCKER_LABELS: Record<
  OutcomePlaceOrderBlocker,
  (context: BlockerLabelContext) => MessageDescriptor | null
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
  belowMinNotional: ({ minNotional }) =>
    msg({ message: `Min ${ph({ min: String(minNotional) })}` }),
};

export function outcomeBlockerLabel(
  code: OutcomePlaceOrderBlocker,
  context: BlockerLabelContext,
  i18n: I18n,
): string | null {
  const label = BLOCKER_LABELS[code](context);
  return label === null ? null : i18n._(label);
}

/** 字段下的完整反馈句（与按钮短标签分开：按钮写主原因，字段写怎么改）。 */
export function outcomeIssueText(
  code: OutcomePlaceOrderBlocker,
  context: BlockerLabelContext & { readonly quoteToken: string },
  i18n: I18n,
): string | null {
  switch (code) {
    case "missingSize":
      return i18n._(msg`Enter an order size`);
    case "invalidSizeLot":
      return i18n._(msg`Size precision exceeds this market's lot size`);
    case "missingPrice":
      return i18n._(msg`Enter a limit price`);
    case "invalidPrice":
      return i18n._(msg`Price precision exceeds this market's tick size`);
    case "insufficientBalance":
      return context.side === "buy"
        ? i18n._(msg`Insufficient balance`)
        : i18n._(msg`Insufficient shares`);
    case "belowMinNotional":
      return i18n._(
        msg({
          message: `Order value is below the minimum of ${ph({ min: String(context.minNotional) })} ${ph({ quote: context.quoteToken })}.`,
        }),
      );
    case "missingMid":
    case "writerNotReady":
    case "unresolvedAttempt":
      return null;
  }
}

export interface OutcomeFeedbackNames {
  /** 实际侧的展示名（具名两侧取 metadata 标签，标准两侧即 Yes / No）。 */
  readonly sideLabel: string;
  /** 结果名；单结果市场的 slot 名是协议模板名（如 `Recurring`），不是用户可识别的结果，传空串省略。 */
  readonly slotName: string;
}

/** `Yes · Below 4.3%`；无结果名时只剩侧名。 */
function feedbackSubject(names: OutcomeFeedbackNames): string {
  return names.slotName === "" ? names.sideLabel : `${names.sideLabel} · ${names.slotName}`;
}

type ReceiptMessage = (
  receipt: OutcomeOrderReceipt,
  names: OutcomeFeedbackNames,
  i18n: I18n,
) => string;

function actionOf(receipt: OutcomeOrderReceipt, i18n: I18n): string {
  return receipt.params["side"] === "sell" ? i18n._(msg`Sell`) : i18n._(msg`Buy`);
}

/**
 * 回执 code → 表单内结果行文案的穷尽映射（ADR-0187 决策 6）：漏一个 code 即编译错误。
 * `unknown` 只引导核实，不暗示可重试；未发出与拒单分开。
 */
const OUTCOME_RECEIPT_MESSAGES: Record<OutcomeOrderFeedbackCode, ReceiptMessage> = {
  filled: (receipt, names, i18n) =>
    i18n._(
      msg({
        message: `${ph({ action: actionOf(receipt, i18n) })} ${ph({ subject: feedbackSubject(names) })} filled ${ph({ size: receipt.params["totalSz"] ?? "" })} shares @ ${ph({ price: receipt.params["avgPx"] ?? "" })}`,
      }),
    ),
  resting: (receipt, names, i18n) =>
    i18n._(
      msg({
        message: `${ph({ action: actionOf(receipt, i18n) })} ${ph({ subject: feedbackSubject(names) })} limit order placed`,
      }),
    ),
  accepted: (_receipt, _names, i18n) =>
    i18n._(msg`Order accepted. Check your open orders and history.`),
  unknown: (_receipt, _names, i18n) =>
    i18n._(msg`Order result is unknown. Check your open orders and history.`),
  offline: (_receipt, _names, i18n) => i18n._(SUBMISSION_OFFLINE),
  notSent: (receipt, _names, i18n) => {
    const error = receipt.params["error"];
    return notSentMessage(error ? formatReject(error, i18n) : "", i18n);
  },
  blocked: (_receipt, _names, i18n) =>
    i18n._(msg`This order can’t be submitted. Check the size and price.`),
  agentInvalid: (_receipt, _names, i18n) => i18n._(agentInvalidMessage),
  builderUnapproved: (_receipt, _names, i18n) => i18n._(builderFeeRevokedMessage),
  error: (receipt, _names, i18n) => {
    const error = receipt.params["error"];
    return error ? formatReject(error, i18n) : i18n._(msg`Order failed. Please try again.`);
  },
};

/** 回执 → 表单内结果行文案。 */
export function outcomeOrderFeedbackMessage(
  receipt: OutcomeOrderReceipt,
  names: OutcomeFeedbackNames,
  i18n: I18n,
): string {
  return OUTCOME_RECEIPT_MESSAGES[receipt.code](receipt, names, i18n);
}
