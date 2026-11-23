/**
 * useModifyOrder —— apps/web 壳的 Open Orders inline 改单「提交 + 反馈」绑定 seam
 * （ADR-0049 决策5 shell-binding-over-headless-core）。
 *
 * 组合平台中立内核（经 `@sigla/perps` `.` 门发布）：`prepareOpenOrderModify`（纯计划器）
 * + `@sigla/perps` 的 `useModifyOrderMutation`（唯一提交点 `repo.modifyOrder`，带 always_place），在壳里绑 `runWithWriteFeedback`
 * （uikit loading→落地原语）。镜像 `useSubmitOrder` 的编排范式，但文案精简专用（PRD Q8c，
 * 不扩 orderFeedback 下单矩阵）。
 *
 * 分支（PRD Q8）：
 * - noop（归一化后 == 原值）→ 静默关编辑器（不弹 toast）。
 * - blocked（不支持的类型/TIF / 非法输入）→ error toast，保持编辑态。
 * - ready → runWithWriteFeedback 提交，落地按内核的 {@link ModifyOrderOutcome} 三态分（SIGLA-514）：
 *   accepted = success + 关编辑器（权威挂单以新 oid 回读）；rejected = error + **保持编辑态**
 *   让用户改正；unknown = warning + 关编辑器（本地草稿不是权威状态），同一 oid 的重发由
 *   action 的 `isAwaitingConfirmation` 挡着，文案刻意不提示重试。
 * - 门挡下不出 toast、关编辑器（门 UI 接管）。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type { TradingWriteAction } from "@sigla/account";
import {
  useModifyOrderActions,
  type ModifyOrderOutcome,
  type OpenOrderModifyField,
  type OpenOrderModifyPlan,
  type Order,
  type PerpMarket,
} from "@sigla/perps";
import { prepareOpenOrderModify } from "@sigla/perps/shell";
import { toast } from "@sigla/uikit/ui/sonner";

import { resolveModifyOrderToast } from "@/account/components/account-activity/cancelModifyFeedback";

import { runWithWriteFeedback } from "../writeFeedback";

export interface ModifyOrderVars {
  readonly market: PerpMarket;
  readonly order: Order;
  readonly field: OpenOrderModifyField;
  readonly rawInput: string;
}

/** perps / spot 两套计划器的 blocked 原因同形（同一闭集）。 */
export type ModifyBlockedReason = Extract<OpenOrderModifyPlan, { status: "blocked" }>["reason"];

/** blocked 原因 → 落地文案（纯映射）。 */
export function modifyBlockedMessage(reason: ModifyBlockedReason, i18n: I18n): string {
  switch (reason) {
    case "invalidInput":
      return i18n._(msg`Please enter a valid number`);
    case "unsupportedTif":
      return i18n._(msg`Modifying this TIF order is not supported`);
    case "unsupportedOrderType":
      return i18n._(msg`Modifying this order type is not supported`);
  }
}

/**
 * ready 之后的提交 + 反馈（perps / spot 共用，两边落地口径必须一致）：loading → 按内核三态落 toast；
 * rejected 保留编辑态（草稿还能改正），accepted / unknown / 门挡下都收编辑器——
 * 后两者的最终答案都在权威挂单里，本地草稿说了不算。
 */
export function submitModifyWithFeedback(
  action: Pick<TradingWriteAction<ModifyOrderOutcome, unknown>, "disabled" | "reason" | "run">,
  i18n: I18n,
  onDone?: () => void,
): void {
  void runWithWriteFeedback(action, {
    loading: i18n._(msg`Modify request submitted`),
    success: (result) =>
      resolveModifyOrderToast(result, i18n, {
        success: i18n._(msg`Modified order`),
        failure: msg`Modification failed`,
      }),
    // `run()` 已不再抛 transport 异常（三态收在 outcome 里），这条只兜意料外的编程错误。
    error: () => i18n._(msg`Modification failed`),
  }).then((outcome) => {
    if (outcome === undefined) return;
    if (!outcome.ran) {
      if (outcome.reason?.kind === "gate") onDone?.();
      return;
    }
    if (outcome.result.kind !== "rejected") onDone?.();
  });
}

export function useModifyOrder() {
  const { i18n } = useLingui();
  const actionFor = useModifyOrderActions();

  /**
   * 提交一笔 inline 改单。`onDone` 仅在「noop 静默」与「ack 成功」后回调（供关闭编辑器）；
   * blocked 与抛错都不触发 onDone（编辑态保留，让用户改正或重试）。
   */
  const submit = (vars: ModifyOrderVars, onDone?: () => void): void => {
    // 表格铅笔一次只编辑一格，另一格交给计划器沿用原值。
    const plan = prepareOpenOrderModify({
      market: vars.market,
      order: vars.order,
      edits: { [vars.field]: vars.rawInput },
    });
    if (plan.status === "noop") {
      onDone?.();
      return;
    }
    if (plan.status === "blocked") {
      toast.error(modifyBlockedMessage(plan.reason, i18n));
      return;
    }
    const action = actionFor({ market: vars.market, oid: plan.oid, order: plan.order });
    submitModifyWithFeedback(action, i18n, onDone);
  };

  return {
    submit,
    isPending: actionFor.pendingOid !== undefined,
    pendingOid: actionFor.pendingOid,
    /**
     * 该 oid 上一次改单还没被权威挂单收敛。表格必须自己消费它把铅笔关掉：
     * 内核那边 `isPending` **不含**这一态（否则按钮要转 30 秒圈），不关的话按钮一直可点，
     * 每按一次只是静默回放同一个 unknown warning、一个请求都不发。
     */
    isAwaitingConfirmation: actionFor.isAwaitingConfirmation,
  };
}
