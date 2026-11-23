/**
 * useMarketClose —— 市价平仓提交编排（持仓行「Market」动作）。
 *
 * 固定命令写动作 `useMarketCloseActions`（裁决与命令都由命令自身派生）→ 内核回执 → 写确认面生命周期
 * （ADR-0204；本入口没有面，只呈现与门挡下提示）。平仓 = 反向 reduceOnly IOC 市价单。服务免弹窗一键全平路
 * （带草稿的弹窗走 perps 平仓票）。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useMarketCloseActions, type MarketClosePlan } from "@sigla/perps";

import { useOrderReceiptPresenter } from "../../useOrderReceiptPresenter";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";

export function useMarketClose() {
  const { i18n } = useLingui();
  const actionFor = useMarketCloseActions();
  const presenter = useOrderReceiptPresenter({
    phase: actionFor.submissionPhase,
    loading: i18n._(msg`Order submitted`),
  });
  const lifecycle = useWriteSurfaceLifecycle({ phase: actionFor.submissionPhase });

  /** 提交一笔市价平仓。 */
  const close = (plan: MarketClosePlan): void => {
    void lifecycle.run(actionFor({ command: plan }), { present: presenter.present });
  };

  return { close, isPending: actionFor.isPending };
}
