/**
 * closeAllFeedbackText —— perps 一键平仓**交易写回执 → 本地化文案**（ADR-0311）。分类归 `@sigla/perps`，
 * 壳只做 code → 文案的穷尽映射。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import type {
  CloseAllFeedbackCode,
  PerpsCloseAllReceipt,
} from "../../application/order/close/closeAllReceipt";

type CloseAllMessage = (receipt: PerpsCloseAllReceipt, i18n: I18n) => string;

function priceLabel(receipt: PerpsCloseAllReceipt, i18n: I18n): string {
  return receipt.params["mode"] === "mid" ? i18n._(msg`mid price`) : i18n._(msg`market price`);
}

/** 无一受理：逐腿计数（有就带）+ HL 拒绝原文（有就带，已清洗）。 */
function rejectedMessage(receipt: PerpsCloseAllReceipt, i18n: I18n): string {
  const { failed, error } = receipt.params;
  const reason = error ? formatReject(error, i18n).trim() : "";
  if (failed !== undefined && reason !== "") {
    return i18n._(
      msg({ message: `Close all failed (${ph({ failed })} orders rejected): ${ph({ reason })}` }),
    );
  }
  if (failed !== undefined) {
    return i18n._(msg({ message: `Close all failed (${ph({ failed })} orders rejected)` }));
  }
  if (reason !== "") return i18n._(msg({ message: `Close all failed: ${ph({ reason })}` }));
  return i18n._(msg`Close all failed`);
}

/** Close All 回执 code → 文案的穷尽映射：漏一个 code 即编译错误。 */
const CLOSE_ALL_RECEIPT_MESSAGES: Record<CloseAllFeedbackCode, CloseAllMessage> = {
  "closeAll.placed": (receipt, i18n) => {
    const { submitted = "0" } = receipt.params;
    const price = priceLabel(receipt, i18n);
    return i18n._(
      msg({
        message: `Placed ${ph({ submitted })} orders to close all positions at ${ph({ price })}`,
      }),
    );
  },
  "closeAll.partial": (receipt, i18n) => {
    const { submitted = "0", failed = "0" } = receipt.params;
    const price = priceLabel(receipt, i18n);
    return i18n._(
      msg({
        message: `Placed ${ph({ submitted })} orders to close all positions at ${ph({ price })} (${ph({ failed })} failed)`,
      }),
    );
  },
  "closeAll.rejected": rejectedMessage,
  "closeAll.notReady": (_receipt, i18n) =>
    i18n._(msg`Close all not submitted (positions/market not ready)`),
  // 结果不明的腿可能已成交：只引导核实仓位，不劝重发。
  "closeAll.unconfirmed": (receipt, i18n) => {
    const { submitted = "0", failed = "0", unknown = "0" } = receipt.params;
    return i18n._(
      msg({
        message: `Close all: ${ph({ submitted })} placed, ${ph({ failed })} failed, ${ph({ unknown })} unconfirmed. Check your positions before trying again.`,
      }),
    );
  },
  "submission.offline": (_receipt, i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": (receipt, i18n) => {
    const { error } = receipt.params;
    return notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n);
  },
  "submission.unknown": (_receipt, i18n) =>
    i18n._(msg`Close all result is unknown. Check your positions before trying again.`),
  "builder.unapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "agent.invalid": (_receipt, i18n) => i18n._(agentInvalidMessage),
};

/** Close All 回执 → 本地化 toast 文案。 */
export function formatCloseAllFeedback(receipt: PerpsCloseAllReceipt, i18n: I18n): string {
  return CLOSE_ALL_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
