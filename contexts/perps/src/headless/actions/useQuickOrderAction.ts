import {
  useTradingWriteAction,
  type TradingWriteAction,
  type UnresolvedWriteAttemptControl,
  type WriteActionVerdict,
} from "@sigla/account";
import { lockUnresolvedVerdict } from "@sigla/account/server";

import type { PerpsOrderReceipt } from "../../application/order/submit/orderFeedback";
import type { OrderSubmissionPhase } from "../../application/order/submit/OrderSubmitter";
import {
  ticketWriteTarget,
  unresolvedControlOf,
} from "../../application/order/submit/unresolvedAttempt";
import type { QuickOrderVerdict } from "../../application/order/ticket/quickOrder";
import type { OrderConfirmation } from "../../domain/calculators/orderConfirmationSummary";
import type { OrderDraftBlocker } from "../../domain/value-objects/orderIssue";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";

const MARKET_UNAVAILABLE: OrderDraftBlocker = "missingPrice";

interface QuickOrderSharedInput {
  readonly confirmBeforeOrder: boolean;
  readonly requestConfirmation: (confirmation: OrderConfirmation) => Promise<boolean>;
}

export interface UseQuickOrderActionsInput extends QuickOrderSharedInput {
  readonly verdicts: {
    readonly floatingBuy: QuickOrderVerdict | null;
    readonly floatingSell: QuickOrderVerdict | null;
    readonly ticket: QuickOrderVerdict | null;
  };
}

/**
 * 结果是交易写回执（ADR-0187）：壳只 `present(receipt)`，loading 读 `submissionPhase`。
 * `unresolved` = 本市场本方向的未决写尝试（ADR-0204）：用户确认「我已核实」即 `resolve()`。
 */
export type PerpsQuickOrderAction = TradingWriteAction<PerpsOrderReceipt, OrderDraftBlocker> & {
  readonly unresolved: UnresolvedWriteAttemptControl;
};

function useQuickOrderButtonAction(
  verdict: QuickOrderVerdict | null,
  shared: QuickOrderSharedInput,
  order: ReturnType<typeof useOrderSubmitOutcome>,
): PerpsQuickOrderAction {
  // 快捷单与下单票同一写目标（市场 × 方向，ADR-0204）：任一入口结果不明，两边都锁。
  const target =
    verdict?.canSubmit === true
      ? ticketWriteTarget(verdict.vars.market.coin, verdict.vars.side)
      : undefined;
  const actionVerdict: WriteActionVerdict<PerpsOrderReceipt, OrderDraftBlocker> =
    verdict?.canSubmit === true
      ? { canRun: true, run: () => order.submit(verdict.vars, undefined, target) }
      : {
          canRun: false,
          reason: verdict === null ? MARKET_UNAVAILABLE : verdict.reason,
          attemptable: false,
        };
  const confirmation =
    verdict?.canSubmit === true
      ? {
          required: shared.confirmBeforeOrder,
          request: () => shared.requestConfirmation(verdict.confirmation),
        }
      : undefined;
  const unresolved = unresolvedControlOf(
    target === undefined ? undefined : { ledger: order.unresolved, target },
  );
  const action = useTradingWriteAction({
    verdict: lockUnresolvedVerdict(actionVerdict, unresolved, "unresolvedAttempt"),
    isPending: order.isPending,
    confirmation,
  });
  return { ...action, unresolved };
}

/** 三个快捷下单按钮共享一个 writer/mutation/phase，避免同一 surface 创建四条写路径。 */
export function useQuickOrderActions(input: UseQuickOrderActionsInput): {
  readonly actions: {
    readonly floatingBuy: PerpsQuickOrderAction;
    readonly floatingSell: PerpsQuickOrderAction;
    readonly ticket: PerpsQuickOrderAction;
  };
  readonly isPending: boolean;
  readonly submissionPhase: OrderSubmissionPhase | null;
} {
  const order = useOrderSubmitOutcome();
  const shared: QuickOrderSharedInput = input;
  return {
    actions: {
      floatingBuy: useQuickOrderButtonAction(input.verdicts.floatingBuy, shared, order),
      floatingSell: useQuickOrderButtonAction(input.verdicts.floatingSell, shared, order),
      ticket: useQuickOrderButtonAction(input.verdicts.ticket, shared, order),
    },
    isPending: order.isPending,
    submissionPhase: order.submissionPhase,
  };
}
