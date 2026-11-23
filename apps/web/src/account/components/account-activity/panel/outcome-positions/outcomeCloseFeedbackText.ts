/**
 * outcomeCloseFeedbackText —— outcome 平仓（全部 / 行内 Market / 行内 Limit）**交易写回执 → web 文案**
 * （ADR-0187）。分类归 `@sigla/outcome`，壳只做 code → 文案的穷尽映射。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { OutcomeCloseFeedbackCode, OutcomeCloseReceipt } from "@sigla/outcome";
import {
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import { walletErrorMessages } from "../../../../walletErrorMessages";

type CloseMessage = (receipt: OutcomeCloseReceipt, i18n: I18n) => string;

/** 无一受理的拒单文案按入口分（沿用迁移前三个入口各自的口径）。 */
function rejectedMessage(receipt: OutcomeCloseReceipt, i18n: I18n): string {
  const { entry, failed = "0" } = receipt.params;
  if (entry === "row") return i18n._(msg`Close position failed`);
  if (entry === "limit") return i18n._(msg`Place limit order failed`);
  return i18n._(msg({ message: `Close outcomes failed (${ph({ failed })} orders rejected)` }));
}

function closeNotSentMessage(receipt: OutcomeCloseReceipt, i18n: I18n): string {
  const { error } = receipt.params;
  return notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n);
}

/** outcome 平仓回执 code → 文案的穷尽映射：漏一个 code 即编译错误。 */
const CLOSE_RECEIPT_MESSAGES: Record<OutcomeCloseFeedbackCode, CloseMessage> = {
  "closeAll.submitted": (receipt, i18n) => {
    const { submitted = "0", failed = "0" } = receipt.params;
    return failed !== "0"
      ? i18n._(
          msg({
            message: `Submitted ${ph({ submitted })} outcome closes (${ph({ failed })} failed)`,
          }),
        )
      : i18n._(msg({ message: `Submitted ${ph({ submitted })} outcome closes` }));
  },
  "closeRow.closed": (_receipt, i18n) => i18n._(msg`Position closed`),
  "closeLimit.placed": (_receipt, i18n) => i18n._(msg`Limit order placed`),
  // 有任一笔传输态不明：可能已上链，引导核实而非重试（SIGLA-1517）。
  "close.unknown": (_receipt, i18n) =>
    i18n._(msg`Order result is unknown. Check your open orders and history.`),
  "close.offline": (_receipt, i18n) => i18n._(SUBMISSION_OFFLINE),
  "close.notSent": closeNotSentMessage,
  "close.agentInvalid": (_receipt, i18n) => i18n._(walletErrorMessages.agentInvalid),
  "close.builderUnapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "close.rejected": rejectedMessage,
};

/** outcome 平仓回执 → Web 本地化 toast 文案。 */
export function formatOutcomeCloseFeedback(receipt: OutcomeCloseReceipt, i18n: I18n): string {
  return CLOSE_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
