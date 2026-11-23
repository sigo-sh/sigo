/**
 * useReverse —— 反向开仓提交编排（持仓行「Reverse」动作，免确认一键路）。
 * buildReverseVars → 内核回执 → 写确认面生命周期（ADR-0204；本入口没有面，只呈现与门挡下提示）。
 * 反向 = 单笔 2×size 反向市价、非 reduceOnly。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useReverseActions, type ReversePlan } from "@sigla/perps";

import { useOrderReceiptPresenter } from "../../useOrderReceiptPresenter";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";

export function useReverse() {
  const { i18n } = useLingui();
  const actionFor = useReverseActions();
  const presenter = useOrderReceiptPresenter({
    phase: actionFor.submissionPhase,
    loading: i18n._(msg`Order submitted`),
  });
  const lifecycle = useWriteSurfaceLifecycle({ phase: actionFor.submissionPhase });

  const reverse = (plan: ReversePlan): void => {
    void lifecycle.run(actionFor({ command: plan }), { present: presenter.present });
  };

  return { reverse, isPending: actionFor.isPending };
}
