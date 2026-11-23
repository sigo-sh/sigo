/**
 * usePositionTpslAction —— 仓位 TP/SL 提交的成品写动作（ADR-0108 决策 3 / 5）。
 *
 * 此前它不与下单共用门控，交易者会遇到「下单能提交、TP/SL 却静默失败」。现在与下单按钮、
 * 平仓 / 反手同一处折叠门 × 裁决 × in-flight。
 *
 * 裁决直接吃内核既有的 `PositionTpslAssessment`（`assessPositionTpslDraft` 产），壳不再自己
 * 重算「有效性」——阻塞原因也原样透传该 assessment 的 blocker 词汇。
 */
import {
  useTradingWriteAction,
  type TradingWriteAction,
  type WriteActionVerdict,
} from "@sigla/account";

import type {
  PositionTpslAssessment,
  PositionTpslBlocker,
} from "../../application/position/PositionTpsl";
import {
  useSubmitPositionTpsl,
  type PositionTpslSubmitOutcome,
  type PositionTpslSubmitPlan,
} from "../hooks/position/useSubmitPositionTpsl";

export type PerpsPositionTpslAction = TradingWriteAction<
  PositionTpslSubmitOutcome,
  PositionTpslBlocker
>;

export interface UsePositionTpslActionInput {
  readonly assessment: PositionTpslAssessment;
  readonly plan: PositionTpslSubmitPlan;
}

/** TP/SL 弹窗没有「点一下亮逐格错误」的面（每格自己就带提示），故 attemptable 恒 false。 */
export function usePositionTpslAction({
  assessment,
  plan,
}: UsePositionTpslActionInput): PerpsPositionTpslAction {
  const submit = useSubmitPositionTpsl();
  const verdict: WriteActionVerdict<PositionTpslSubmitOutcome, PositionTpslBlocker> =
    assessment.canSubmit
      ? { canRun: true, run: () => submit.submit(plan) }
      : {
          canRun: false,
          // assessment 不可提交时必有 blocker；缺省兜到「腿都没开」这一档，不臆造。
          reason: assessment.blockers[0] ?? "missingLeg",
          attemptable: false,
        };

  return useTradingWriteAction({ verdict, isPending: submit.isPending });
}
