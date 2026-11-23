/**
 * perps 下单回执 → toast 文案（ADR-0331 §1：两壳共用的文案表归所属 context `headless/`）。
 *
 * 平台中立分类归 `application/order/submit/orderFeedback`；公共句（拒单原文 / 未发出 / 成交句式）取自
 * `@sigla/trading-kernel/headless`。口径对齐官方前端句式（`bought.or.sold.at.average.price` 等）。
 * 全是 `(receipt, i18n)` 纯函数，经 `/shell` 门给壳的回调 / helper 用。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  CHASE_ORDER_PLACED,
  filledMessage,
  formatReject,
  LIMIT_ORDER_PLACED,
  notSentMessage,
  SUBMISSION_OFFLINE,
  SUBMISSION_PARTIAL,
  SUBMISSION_UNKNOWN,
  TICKET_BLOCKED,
  TWAP_ORDER_SENT,
} from "@sigla/trading-kernel/headless";

import type {
  OrderFeedbackCode,
  PerpsOrderReceipt,
} from "../../application/order/submit/orderFeedback";

type ReceiptMessage = (fb: PerpsOrderReceipt, i18n: I18n) => string;

function filledOf(fb: PerpsOrderReceipt, i18n: I18n): string {
  const { side, coin = "", size = "", avgPx = "" } = fb.params;
  return filledMessage(i18n, "perp", { side, size, coin, avgPx });
}

/**
 * perps 回执 code → 文案的穷尽映射（ADR-0187 决策 6）：漏一个 code 即编译错误。
 * `notSent` 与 `rejected` 文案分开：前者告诉用户可以放心重试，后者透出交易所原因。
 */
const ORDER_RECEIPT_MESSAGES: Record<OrderFeedbackCode, ReceiptMessage> = {
  "open.filled": filledOf,
  "open.partial": filledOf,
  "close.filled": filledOf,
  "close.partial": filledOf,
  "reverse.filled": filledOf,
  "reverse.partial": filledOf,
  "open.resting": (_fb, i18n) => i18n._(LIMIT_ORDER_PLACED),
  "close.resting": (_fb, i18n) => i18n._(LIMIT_ORDER_PLACED),
  // 子单部分受理时 classifier 降为 warning，沿用 submission.partial 口径。
  "scale.placed": (fb, i18n) =>
    fb.tone === "warning" ? i18n._(SUBMISSION_PARTIAL) : i18n._(LIMIT_ORDER_PLACED),
  "twap.started": (_fb, i18n) => i18n._(TWAP_ORDER_SENT),
  "trailing.placed": (_fb, i18n) => i18n._(msg`Trailing stop order sent`),
  "trigger.placed": (fb, i18n) => {
    const { tpsl, execution } = fb.params;
    if (tpsl === "sl") {
      return execution === "market"
        ? i18n._(msg`Stop market order placed.`)
        : i18n._(msg`Stop limit order placed.`);
    }
    return execution === "market"
      ? i18n._(msg`Take market order placed.`)
      : i18n._(msg`Take limit order placed.`);
  },
  "submission.partial": (_fb, i18n) => i18n._(SUBMISSION_PARTIAL),
  "submission.unknown": (_fb, i18n) => i18n._(SUBMISSION_UNKNOWN),
  "submission.offline": (_fb, i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": (fb, i18n) => {
    const { error = "" } = fb.params;
    return notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n);
  },
  "ticket.blocked": (_fb, i18n) => i18n._(TICKET_BLOCKED),
  "chase.placed": (_fb, i18n) => i18n._(CHASE_ORDER_PLACED),
  "agent.invalid": (_fb, i18n) => i18n._(agentInvalidMessage),
  "builder.unapproved": (_fb, i18n) => i18n._(builderFeeRevokedMessage),
  error: (fb, i18n) => {
    const { error = "" } = fb.params;
    return error ? formatReject(error, i18n) : i18n._(msg`Order rejected`);
  },
  "open.accepted": (_fb, i18n) => i18n._(msg`Order accepted`),
};

/** perps 交易写回执 → 本地化 toast 文案。 */
export function formatOrderFeedback(fb: PerpsOrderReceipt, i18n: I18n): string {
  return ORDER_RECEIPT_MESSAGES[fb.code](fb, i18n);
}
