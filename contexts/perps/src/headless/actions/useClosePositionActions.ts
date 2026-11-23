/**
 * 固定命令的平仓 / 反手成品写动作（免弹窗一键平仓、反手）。带草稿的单仓平仓票见 `usePositionCloseAction`。
 */
import {
  useTradingWriteIntent,
  type TradingWriteAction,
  type UnresolvedWriteAttemptControl,
  type WriteActionVerdict,
} from "@sigla/account";
import { createTradingWriteAction, lockUnresolvedVerdict } from "@sigla/account/server";

import {
  computeClosePlan,
  computeClosePlanFromSize,
} from "../../application/order/close/closePlan";
import {
  buildMarketCloseVars,
  type MarketClosePlan,
} from "../../application/order/close/marketClose";
import { buildReverseVars, type ReversePlan } from "../../application/order/close/reverseOpen";
import type { OrderIntent, PerpsOrderReceipt } from "../../application/order/submit/orderFeedback";
import type { OrderSubmissionPhase } from "../../application/order/submit/OrderSubmitter";
import {
  positionWriteTarget,
  unresolvedControlOf,
} from "../../application/order/submit/unresolvedAttempt";
import {
  resolveCloseVerdict,
  resolveReverseVerdict,
  type CloseBlocker,
} from "../../application/position/closeVerdict";
import type { PlaceOrderVars } from "../../domain/value-objects/orderIntent";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";

/** `unresolved` = 该持仓上的未决写尝试（ADR-0204）：壳读锁态、用户确认「我已核实」即 `resolve()`。 */
export type PerpsCloseAction<TResult> = TradingWriteAction<TResult, CloseBlocker> & {
  readonly unresolved: UnresolvedWriteAttemptControl;
};

/**
 * 固定命令的成品写动作工厂：结果是交易写回执（ADR-0187），壳只 `present(receipt)`；
 * loading 读 `submissionPhase`。
 */
interface SemanticCloseActionFactory<TPlan> {
  (input: { readonly command: TPlan }): PerpsCloseAction<PerpsOrderReceipt>;
  readonly isPending: boolean;
  readonly submissionPhase: OrderSubmissionPhase | null;
}

/** 命令动作的裁决形状。 */
type CommandVerdict =
  { readonly canSubmit: true } | { readonly canSubmit: false; readonly reason: CloseBlocker };

function createCommandAction(input: {
  readonly gateKind: ReturnType<typeof useTradingWriteIntent>["gateKind"];
  readonly guard: () => boolean;
  readonly captureReadiness: ReturnType<typeof useTradingWriteIntent>["captureReadiness"];
  readonly verdict: CommandVerdict;
  readonly vars: PlaceOrderVars | null;
  readonly intent: OrderIntent;
  readonly mutation: ReturnType<typeof useOrderSubmitOutcome>;
  /** 写目标所属持仓（ADR-0204）；无持仓的命令为 null，不登记也不锁。 */
  readonly coin: string | null;
}): PerpsCloseAction<PerpsOrderReceipt> {
  const { vars } = input;
  const target = input.coin === null ? undefined : positionWriteTarget(input.coin);
  const verdict: WriteActionVerdict<PerpsOrderReceipt, CloseBlocker> =
    input.verdict.canSubmit && vars !== null
      ? { canRun: true, run: () => input.mutation.submit(vars, input.intent, target) }
      : {
          canRun: false,
          reason: input.verdict.canSubmit ? "noPosition" : input.verdict.reason,
          attemptable: false,
        };
  const unresolved = unresolvedControlOf(
    target === undefined ? undefined : { ledger: input.mutation.unresolved, target },
  );
  return {
    ...createTradingWriteAction({
      gateKind: input.gateKind,
      guard: input.guard,
      captureReadiness: input.captureReadiness,
      verdict: lockUnresolvedVerdict(verdict, unresolved, "unresolvedAttempt"),
      isPending: input.mutation.isPending,
    }),
    unresolved,
  };
}

export function useMarketCloseActions(): SemanticCloseActionFactory<MarketClosePlan> {
  const intent = useTradingWriteIntent();
  const mutation = useOrderSubmitOutcome();
  const actionFor = ({ command }: Parameters<SemanticCloseActionFactory<MarketClosePlan>>[0]) => {
    // 固定命令无草稿：裁决用的 plan 由命令自身派生，壳不再另拼一份。
    const plan =
      command.size === undefined
        ? computeClosePlan(command.position, command.market, command.pct, command.mid)
        : computeClosePlanFromSize(command.position, command.market, command.size, command.mid);
    return createCommandAction({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: resolveCloseVerdict({ mode: "market", plan, mid: command.mid }),
      vars: buildMarketCloseVars(command),
      intent: "close",
      mutation,
      coin: command.position.coin,
    });
  };
  return Object.assign(actionFor, {
    isPending: mutation.isPending,
    submissionPhase: mutation.submissionPhase,
  });
}

export interface ReverseActionFactory {
  (input: { readonly command: ReversePlan | null }): PerpsCloseAction<PerpsOrderReceipt>;
  readonly isPending: boolean;
  readonly submissionPhase: OrderSubmissionPhase | null;
}

export function useReverseActions(): ReverseActionFactory {
  const intent = useTradingWriteIntent();
  const mutation = useOrderSubmitOutcome();
  const actionFor = (input: Parameters<ReverseActionFactory>[0]) =>
    createCommandAction({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: resolveReverseVerdict({
        position: input.command?.position ?? null,
        mid: input.command?.mid,
      }),
      vars: input.command === null ? null : buildReverseVars(input.command),
      intent: "reverse",
      mutation,
      coin: input.command?.position.coin ?? null,
    });
  return Object.assign(actionFor, {
    isPending: mutation.isPending,
    submissionPhase: mutation.submissionPhase,
  });
}

export type { SemanticCloseActionFactory };
