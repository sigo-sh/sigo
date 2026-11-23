/**
 * outcome 写按钮的成品写动作（ADR-0108 决策 3 / 5）。
 *
 * 与永续、现货共用 account 发布的同一个折叠工厂 ⇒ 同一个门在三个市场给出同一个答案。
 * 粒度一个按钮一个 action：下单是**动作 × 侧**，撤单逐行，全部平仓一对一。
 */
import { useSyncExternalStore } from "react";

import {
  useTradingSigner,
  useTradingWriteIntent,
  useUnresolvedWriteAttemptStore,
  type TradingWriteAction,
  type UnresolvedAttemptLedger,
  type UnresolvedWriteAttemptControl,
  type WriteActionVerdict,
} from "@sigla/account";
import { createTradingWriteAction, lockUnresolvedVerdict } from "@sigla/account/server";
import { safeBN } from "@sigla/shared-kernel";
import type { OrderTicketSubmissionPhase } from "@sigla/trading-kernel";

import {
  buildOutcomeClosePlans,
  type OutcomePosition,
} from "../../application/account/projectOutcomePositions";
import type { OutcomeClosePlan } from "../../application/order/closeOutcomePositions";
import type { OutcomeLimitOrderVars } from "../../application/order/OutcomeOrderAssessment";
import type { OutcomeCloseReceipt } from "../../application/order/outcomeOrderFeedback";
import {
  outcomePositionWriteTarget,
  outcomeUnresolvedControlOf,
} from "../../application/order/outcomeUnresolvedAttempt";
import type {
  OutcomePlaceOrderAction,
  UseOutcomePlaceOrderActionInput,
} from "../../application/order/ticket/outcomePlaceOrderAction";
import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import {
  useMergeOutcome,
  useMergeQuestion,
  useNegateOutcome,
  useSplitOutcome,
} from "../hooks/convert/useOutcomeConvert";
import { useCancelOutcomeOrder } from "../hooks/order/useCancelOutcomeOrder";
import { useCloseOutcomePositionAtLimit } from "../hooks/order/useCloseOutcomePositionAtLimit";
import { useCloseOutcomePositions } from "../hooks/order/useCloseOutcomePositions";
import { useOutcomeOrderTicketSelection } from "../hooks/order/useOutcomeOrderTicketSelection";

/** 下单问题词汇：草稿裁决 + 写口未就绪（定义归 ticket 的元数据表）。 */
export type { OutcomePlaceOrderBlocker } from "../../application/order/ticket/outcomeOrderIssueRules";
export type { OutcomePlaceOrderAction } from "../../application/order/ticket/outcomePlaceOrderAction";

/**
 * 撤单 / 全部平仓 / 行内 Limit 平仓 / Convert 四动作的动作侧 blocker 闭集；`unresolvedAttempt` =
 * 该持仓上一次平仓结果不明、尚未核实（ADR-0204 未决写尝试）。
 */
export type OutcomeWriteBlocker =
  "unavailableMarket" | "nothingToClose" | "invalidAmount" | "invalidPrice" | "unresolvedAttempt";

export type OutcomeWriteAction<TResult> = TradingWriteAction<TResult, OutcomeWriteBlocker>;

/**
 * outcome 下单：与永续 / 现货同一条 runtime 组装路径（门 × 逐侧裁决 × 同步提交所有权）。
 * **无确认框**（既有行为：outcome 面直接提交）。按钮态读已发布的逐侧裁决：只有 `unavailable`
 * （行情 / 写口未就绪）置灰；其余不可提交草稿可点，点击即一次提交尝试——置尝试位亮出逐格反馈，
 * `run()` 带回该聚焦的字段。提交由内核跑完并分类成回执（ADR-0187），壳只呈现。
 */
export function useOutcomePlaceOrderAction({
  ticket,
  side,
}: UseOutcomePlaceOrderActionInput): OutcomePlaceOrderAction {
  const gate = useTradingWriteIntent();
  const publication = useOutcomeOrderTicketSelection(ticket, (snapshot) => ({
    button: snapshot[side].button,
    reason: snapshot[side].reason,
    isPending: snapshot.isPending,
  }));
  return ticket.runtime.createAction({ side }, gate, publication);
}

/**
 * 逐行撤单：一次取门、按 oid 现折。**动作自己持有 mutation**——补上 outcome 此前缺的
 * pending 与结果反馈；壳只给签名者与反馈回调，拿不到 exchange repository。
 */
export function useCancelOutcomeOrderActions(): (row: {
  readonly oid: number;
  readonly market: OutcomeMarket | undefined;
  readonly outcomeSide: OutcomeSide;
}) => OutcomeWriteAction<void> {
  const intent = useTradingWriteIntent();
  const signer = useTradingSigner();
  const cancel = useCancelOutcomeOrder(signer);
  const pendingOid = cancel.isPending ? cancel.variables.oid : undefined;

  return (row) =>
    createTradingWriteAction<void, OutcomeWriteBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict:
        row.market === undefined
          ? { canRun: false, reason: "unavailableMarket", unavailable: true }
          : {
              canRun: true,
              run: async () => {
                await cancel.mutateAsync({
                  market: row.market as OutcomeMarket,
                  outcomeSide: row.outcomeSide,
                  oid: row.oid,
                });
              },
            },
      isPending: pendingOid === row.oid,
    });
}

/**
 * 当前会话未决写尝试账本的快照读视图：锁态读本次快照，写落回会话账本。引用随快照变化——派生的
 * 锁与解除控制不会被 React Compiler 按稳定的账本引用记成旧值。
 */
function useUnresolvedLedger(): UnresolvedAttemptLedger {
  const attempts = useUnresolvedWriteAttemptStore();
  const targets = useSyncExternalStore(
    attempts.subscribe,
    attempts.getSnapshot,
    attempts.getSnapshot,
  );
  return {
    register: attempts.register,
    resolve: attempts.resolve,
    concludeCloid: attempts.concludeCloid,
    latestCloid: attempts.latestCloid,
    latestAttempt: attempts.latestAttempt,
    isUnresolved: (target) => targets.has(target),
  };
}

/**
 * 平仓写动作的成品形状：`unresolved` = 该动作所涉持仓的未决写尝试（ADR-0204），壳读锁态、用户
 * 确认「我已核实」即 `resolve()`。
 */
export type OutcomeCloseWriteAction = OutcomeWriteAction<OutcomeCloseReceipt> & {
  readonly unresolved: UnresolvedWriteAttemptControl;
};

/**
 * 平仓写动作：结果是平仓回执（ADR-0187），壳只 `present(receipt)`；loading 读 `submissionPhase`
 * （提交在途即 `confirming`——平仓无回读相位）。
 */
export type OutcomeCloseAction = OutcomeCloseWriteAction & {
  readonly submissionPhase: OrderTicketSubmissionPhase | null;
};

function phaseOf(isPending: boolean): OrderTicketSubmissionPhase | null {
  return isPending ? "confirming" : null;
}

/** 全部平仓：动作持有 mutation 与提交语义；壳只呈现回执。 */
export function useOutcomeCloseAllAction({
  plans,
}: {
  readonly plans: ReadonlyArray<OutcomeClosePlan>;
}): OutcomeCloseAction {
  const intent = useTradingWriteIntent();
  const close = useCloseOutcomePositions("all");
  const ledger = useUnresolvedLedger();
  const verdict: WriteActionVerdict<OutcomeCloseReceipt, OutcomeWriteBlocker> =
    plans.length > 0
      ? { canRun: true, run: () => close.mutateAsync(plans) }
      : { canRun: false, reason: "nothingToClose", unavailable: true };
  // 任一持仓结果不明即整体锁：全部平仓会把那一腿原样再发一次。
  const targets = plans.map((plan) => outcomePositionWriteTarget(plan.market, plan.outcomeSide));
  const unresolved = outcomeUnresolvedControlOf(ledger, () => targets);
  return Object.assign(
    createTradingWriteAction({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: lockUnresolvedVerdict(verdict, unresolved, "unresolvedAttempt"),
      isPending: close.isPending,
    }),
    { unresolved, submissionPhase: phaseOf(close.isPending) },
  );
}

/** 行内 Market 平仓的动作工厂：每行各算一次裁决，共用同一 mutation 的在途相位。 */
export interface OutcomeCloseRowActionFactory {
  (row: OutcomePosition): OutcomeCloseWriteAction;
  readonly submissionPhase: OrderTicketSubmissionPhase | null;
}

/**
 * 行内 Market 平仓（SIGLA-1453）：与全部平仓共用同一条批量命令，单元素计划（该行
 * `availableSize`）。一个 hook 实例、一个 mutation，供表格里每一行调用；pending 按
 * `market.outcomeId` + `outcomeSide` 现折（镜像 {@link useCancelOutcomeOrderActions} 按 oid
 * 现折 pending 的写法——单 mutation 同时服务多行，不能恒 true/false）。
 */
export function useOutcomeCloseRowActions(): OutcomeCloseRowActionFactory {
  const intent = useTradingWriteIntent();
  const close = useCloseOutcomePositions("row");
  const ledger = useUnresolvedLedger();
  const pendingPlan = close.isPending ? close.variables[0] : undefined;

  const actionFor = (row: OutcomePosition): OutcomeCloseWriteAction => {
    const plans = buildOutcomeClosePlans([row]);
    const verdict: WriteActionVerdict<OutcomeCloseReceipt, OutcomeWriteBlocker> =
      plans.length > 0
        ? { canRun: true, run: () => close.mutateAsync(plans) }
        : { canRun: false, reason: "nothingToClose", unavailable: true };
    const targets =
      row.market === null || row.side === null
        ? []
        : [outcomePositionWriteTarget(row.market, row.side)];
    const unresolved = outcomeUnresolvedControlOf(ledger, () => targets);
    return {
      ...createTradingWriteAction({
        gateKind: intent.gateKind,
        guard: intent.guard,
        captureReadiness: intent.captureReadiness,
        verdict: lockUnresolvedVerdict(verdict, unresolved, "unresolvedAttempt"),
        isPending:
          pendingPlan !== undefined &&
          row.market !== null &&
          pendingPlan.market.outcomeId === row.market.outcomeId &&
          pendingPlan.outcomeSide === row.side,
      }),
      unresolved,
    };
  };
  return Object.assign(actionFor, { submissionPhase: phaseOf(close.isPending) });
}

/**
 * 行内 Limit 平仓（SIGLA-1454）：价格裁决已在调用方完成（`assessOutcomeCloseLimitDraft`，调用方
 * 同时拿裁决的 `blockers` 渲染字段级错误文案），这里只接这一次性冻结的 `vars`，决定门 ×
 * 可提交 × pending——`vars` 为 `null` 时视为「价格未通过裁决」，统一归一个粗粒度 `invalidPrice`。
 *
 * 每行一个独立对话框实例（镜像 `useSplitOutcomeAction` 等 Convert 动作的分工：对话框自己持有
 * 价格 state，本 hook 随对话框实例一同挂载/卸载，不与其余行共享 mutation），故不需要像
 * {@link useOutcomeCloseRowActions} 那样按 `outcomeId`/`outcomeSide` 现折 pending。
 */
export function useOutcomeCloseRowLimitAction({
  vars,
}: {
  readonly vars: OutcomeLimitOrderVars | null;
}): OutcomeCloseAction {
  const intent = useTradingWriteIntent();
  const close = useCloseOutcomePositionAtLimit();
  const ledger = useUnresolvedLedger();
  const verdict: WriteActionVerdict<OutcomeCloseReceipt, OutcomeWriteBlocker> =
    vars !== null
      ? { canRun: true, run: () => close.mutateAsync(vars) }
      : { canRun: false, reason: "invalidPrice" };
  const targets = vars === null ? [] : [outcomePositionWriteTarget(vars.market, vars.outcomeSide)];
  const unresolved = outcomeUnresolvedControlOf(ledger, () => targets);
  return Object.assign(
    createTradingWriteAction({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: lockUnresolvedVerdict(verdict, unresolved, "unresolvedAttempt"),
      isPending: close.isPending,
    }),
    { unresolved, submissionPhase: phaseOf(close.isPending) },
  );
}

// ---------------------------------------------------------------------------
// Convert（SIGLA-1384）：Split / Merge Outcome / Merge Question / Negate Outcome。
// 一个按钮一个成品动作，与下单 / 平仓同一折叠工厂；四动作共享「amount 非法 → 不可提交」
// 这一条动作侧裁决，门侧判定仍交 createTradingWriteAction。
// ---------------------------------------------------------------------------

/** amount 合法 = 非 NaN 且严格为正（BigNumber 安全，挡 `safeBN("abc")` 之类的用户输入）。 */
function isConvertAmountValid(amount: string): boolean {
  const value = safeBN(amount);
  return !value.isNaN() && value.isGreaterThan(0);
}

export interface OutcomeSplitSubmission {
  readonly market: OutcomeMarket;
  readonly amount: string;
}

/** Split Outcome：X quote token → X 份 Yes + X 份 No。 */
export function useSplitOutcomeAction(
  submission: OutcomeSplitSubmission,
): OutcomeWriteAction<void> {
  const intent = useTradingWriteIntent();
  const mutation = useSplitOutcome();
  const verdict: WriteActionVerdict<void, OutcomeWriteBlocker> = isConvertAmountValid(
    submission.amount,
  )
    ? { canRun: true, run: () => mutation.mutateAsync(submission) }
    : { canRun: false, reason: "invalidAmount" };
  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending: mutation.isPending,
  });
}

export interface OutcomeMergeOutcomeSubmission {
  readonly market: OutcomeMarket;
  readonly amount: string;
}

/** Merge Outcome：X 份 Yes + X 份 No → X quote token。 */
export function useMergeOutcomeAction(
  submission: OutcomeMergeOutcomeSubmission,
): OutcomeWriteAction<void> {
  const intent = useTradingWriteIntent();
  const mutation = useMergeOutcome();
  const verdict: WriteActionVerdict<void, OutcomeWriteBlocker> = isConvertAmountValid(
    submission.amount,
  )
    ? { canRun: true, run: () => mutation.mutateAsync(submission) }
    : { canRun: false, reason: "invalidAmount" };
  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending: mutation.isPending,
  });
}

export interface OutcomeMergeQuestionSubmission {
  readonly market: OutcomeMarket;
  readonly questionId: number;
  readonly amount: string;
}

/** Merge Question：question 名下每个 outcome 各 X 份 Yes → X quote token。 */
export function useMergeQuestionAction(
  submission: OutcomeMergeQuestionSubmission,
): OutcomeWriteAction<void> {
  const intent = useTradingWriteIntent();
  const mutation = useMergeQuestion();
  const verdict: WriteActionVerdict<void, OutcomeWriteBlocker> = isConvertAmountValid(
    submission.amount,
  )
    ? { canRun: true, run: () => mutation.mutateAsync(submission) }
    : { canRun: false, reason: "invalidAmount" };
  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending: mutation.isPending,
  });
}

export interface OutcomeNegateOutcomeSubmission {
  readonly market: OutcomeMarket;
  readonly questionId: number;
  readonly amount: string;
}

/** Negate Outcome：X 份 No（某 outcome）→ question 名下其余每个 outcome 各 X 份 Yes。 */
export function useNegateOutcomeAction(
  submission: OutcomeNegateOutcomeSubmission,
): OutcomeWriteAction<void> {
  const intent = useTradingWriteIntent();
  const mutation = useNegateOutcome();
  const verdict: WriteActionVerdict<void, OutcomeWriteBlocker> = isConvertAmountValid(
    submission.amount,
  )
    ? { canRun: true, run: () => mutation.mutateAsync(submission) }
    : { canRun: false, reason: "invalidAmount" };
  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending: mutation.isPending,
  });
}
