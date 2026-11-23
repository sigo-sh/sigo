/**
 * useOutcomeCloseReceiptPresenter —— outcome 平仓回执的 web 呈现（ADR-0187）：loading 读写动作的
 * `submissionPhase`，文案按入口给；回执落 toast + 授权类 effect 走共用骨架 `useReceiptToastPresenter`。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type { OutcomeCloseEntry, OutcomeCloseReceipt } from "@sigla/outcome";
import type { OrderTicketSubmissionPhase } from "@sigla/trading-kernel";

import { useReceiptToastPresenter, type ReceiptPresenter } from "../../useOrderReceiptPresenter";
import { formatOutcomeCloseFeedback } from "./outcomeCloseFeedbackText";

export function useOutcomeCloseReceiptPresenter(
  entry: OutcomeCloseEntry,
  phase: OrderTicketSubmissionPhase | null,
): ReceiptPresenter<OutcomeCloseReceipt> {
  const { i18n } = useLingui();
  const loading =
    entry === "all"
      ? i18n._(msg`Closing outcomes…`)
      : entry === "row"
        ? i18n._(msg`Closing position…`)
        : i18n._(msg`Placing limit order…`);
  return useReceiptToastPresenter({ phase, loading }, formatOutcomeCloseFeedback);
}
