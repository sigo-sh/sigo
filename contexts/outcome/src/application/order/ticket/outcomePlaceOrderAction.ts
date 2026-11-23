import type { TradingWriteAction, UnresolvedWriteAttemptControl } from "@sigla/account";

import type { OutcomePlaceOrderVars } from "../OutcomeOrderAssessment";
import type { OutcomeOrderTicketSubmitOutcome } from "../outcomeOrderFeedback";
import type { OutcomeSubmitAttempt } from "../resolveOutcomeOrderTicket";
import type { OutcomeOrderTicketController } from "./OutcomeOrderTicketRuntime";

/** 本次提交尝试冻结的下单载荷（outcome 无确认页，只冻结裁决出的 vars）。 */
export interface OutcomePlaceOrderAttempt {
  readonly side: "buy" | "sell";
  readonly vars: OutcomePlaceOrderVars;
}

/**
 * place-order 的执行结果 = 交易写回执（ADR-0187，或 `withheld` 不呈现）+ 本次尝试冻结的载荷。
 * 壳只 `present(receipt)`，loading 读票据快照的 `submissionPhase`。
 */
export type OutcomePlaceOrderResult = OutcomeOrderTicketSubmitOutcome & {
  readonly attempt: OutcomePlaceOrderAttempt;
};

/** 动作侧原因 = 本次提交尝试（主原因 + 该聚焦的字段，ADR-0107 Addendum B2）。 */
export type OutcomePlaceOrderAction = TradingWriteAction<
  OutcomePlaceOrderResult,
  OutcomeSubmitAttempt
> & {
  /**
   * 本票据（Yes/No × 该侧）的未决写尝试（ADR-0204）：用户确认「我已核实」即 `resolve()`；主动
   * 「核实」走 `ticket.runtime.recoverUnknownOrder()`。
   */
  readonly unresolved: UnresolvedWriteAttemptControl;
};

export interface UseOutcomePlaceOrderActionInput {
  readonly ticket: OutcomeOrderTicketController;
  readonly side: "buy" | "sell";
}
