/**
 * useModifySpotOrder —— apps/web 壳的 spot 挂单 inline 改单「提交 + 反馈」绑定 seam（SIGLA-1238）。
 *
 * 镜像 {@link ./useModifyOrder}：组合 `@sigla/spot` 的 `useModifySpotOrderActions().prepare`（纯计划器）
 * + `useModifySpotOrderActions`（唯一提交点 `repo.modifyOrder`，带 always_place），
 * 分支与反馈（noop 静默收起 / blocked error toast 保持编辑态 / ready 三态落 toast）与 perps 同口径，
 * 反馈生命周期共用 `submitModifyWithFeedback`。
 */
import { useLingui } from "@lingui/react";

import {
  useModifySpotOrderActions,
  type SpotMarket,
  type SpotOpenOrder,
  type SpotOpenOrderModifyField,
} from "@sigla/spot";
import { toast } from "@sigla/uikit/ui/sonner";

import { modifyBlockedMessage, submitModifyWithFeedback } from "./useModifyOrder";

export interface ModifySpotOrderVars {
  readonly market: SpotMarket;
  readonly order: SpotOpenOrder;
  readonly field: SpotOpenOrderModifyField;
  readonly rawInput: string;
}

export function useModifySpotOrder() {
  const { i18n } = useLingui();
  const actionFor = useModifySpotOrderActions();

  /** 提交一笔 spot inline 改单；`onDone` 仅在「noop 静默」与「ack 成功 / unknown」后回调。 */
  const submit = (vars: ModifySpotOrderVars, onDone?: () => void): void => {
    // 表格铅笔一次只编辑一格，另一格交给计划器沿用原值。
    const plan = actionFor.prepare({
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
    pendingOid: actionFor.pendingOid,
    /** 该 oid 上一次改单还没被权威挂单收敛：表格必须据此锁住铅笔（见 perps `useModifyOrder`）。 */
    isAwaitingConfirmation: actionFor.isAwaitingConfirmation,
    /** 该挂单能否 inline 改单（不可改的行不渲染铅笔）。 */
    canModify: actionFor.canModify,
  };
}
