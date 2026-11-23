/**
 * outcomeOrderToastText —— apps/web 壳侧：outcome 下单 **交易写回执 → 本地化 toast 文案**
 * （ADR-0187 决策 6 / ADR-0059 描述符上推壳层）。分类归 `@sigla/outcome`（内核出回执），
 * 本层只做 code → 文案的穷尽映射。侧名由壳按市场元数据解析后传入（具名两侧 / 标准 Yes·No）。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { OutcomeOrderFeedbackCode, OutcomeOrderReceipt } from "@sigla/outcome";
import {
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import { walletErrorMessages } from "@/account/walletErrorMessages";

/** 回执之外壳才知道的展示名。 */
export interface OutcomeOrderToastNames {
  /** 两侧展示名（具名两侧取 metadata 标签，标准两侧即本地化的 Yes / No）；按回执的 `outcomeSide` 取。 */
  readonly sideLabels: { readonly yes: string; readonly no: string };
  /** 结果名；单结果市场的 slot 名是协议模板名（如 `Recurring`），不是用户可识别的结果，传空串省略。 */
  readonly slotName: string;
}

type ReceiptMessage = (
  receipt: OutcomeOrderReceipt,
  names: OutcomeOrderToastNames,
  i18n: I18n,
) => string;

/** `Buy Yes · Akami`：方向 + 结局 + 结果名；无结果名时只剩侧名。 */
function subjectOf(receipt: OutcomeOrderReceipt, names: OutcomeOrderToastNames, i18n: I18n) {
  const { side, outcomeSide } = receipt.params;
  const action = side === "buy" ? i18n._(msg`Buy`) : i18n._(msg`Sell`);
  const outcome = outcomeSide === "yes" ? names.sideLabels.yes : names.sideLabels.no;
  return { action, label: names.slotName === "" ? outcome : `${outcome} · ${names.slotName}` };
}

/** outcome 下单回执 code → 文案的穷尽映射：漏一个 code 即编译错误。 */
const OUTCOME_RECEIPT_MESSAGES: Record<OutcomeOrderFeedbackCode, ReceiptMessage> = {
  filled: (receipt, names, i18n) => {
    const { action, label } = subjectOf(receipt, names, i18n);
    const filledSz = receipt.params["totalSz"] ?? "";
    const filledPx = receipt.params["avgPx"] ?? "";
    return i18n._(msg`${action} ${label} filled ${filledSz} shares @ ${filledPx}`);
  },
  resting: (receipt, names, i18n) => {
    const { action, label } = subjectOf(receipt, names, i18n);
    return i18n._(msg`${action} ${label} limit order placed`);
  },
  accepted: (_receipt, _names, i18n) =>
    i18n._(msg`Order accepted. Check your open orders and history.`),
  unknown: (_receipt, _names, i18n) =>
    i18n._(msg`Order result is unknown. Check your open orders and history.`),
  offline: (_receipt, _names, i18n) => i18n._(SUBMISSION_OFFLINE),
  // 未发出：有原因就带上（经 `formatReject` 清洗），告诉用户可以放心重试。
  notSent: (receipt, _names, i18n) => {
    const error = receipt.params["error"];
    return notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n);
  },
  blocked: (_receipt, _names, i18n) => i18n._(msg`Order conditions changed. Check the form.`),
  agentInvalid: (_receipt, _names, i18n) => i18n._(walletErrorMessages.agentInvalid),
  builderUnapproved: (_receipt, _names, i18n) => i18n._(builderFeeRevokedMessage),
  // HL 拒单原因原文透出（经 formatReject 清洗协议尾巴，同 perps/spot 口径），缺省才用通用文案。
  error: (receipt, _names, i18n) => {
    const error = receipt.params["error"];
    return error ? formatReject(error, i18n) : i18n._(msg`Order failed. Please try again.`);
  },
};

/** outcome 下单回执 → Web 本地化 toast 文案。 */
export function formatOutcomeOrderFeedback(
  receipt: OutcomeOrderReceipt,
  names: OutcomeOrderToastNames,
  i18n: I18n,
): string {
  return OUTCOME_RECEIPT_MESSAGES[receipt.code](receipt, names, i18n);
}
