/**
 * usePositionActions —— 持仓行动作编排控制器（apps/web 壳绑定，ADR-0049 issue 03）。
 *
 * 收编 PositionsView 散落的 5 个 dialog `useState` + 命令式 mark 快照 + mutation 接线：
 * 对外一个判别联合 `active`（同时至多一个弹窗）+ `dispatch` 入口 + 各弹窗 confirm/pending。
 * 决策（skip→直接下发 vs 开弹窗）委托纯函数 `resolvePositionAction`（`@sigla/perps` 已单测）；
 * mark 快照经 `.` 门 `useReadMarkSnapshot` seam 读，不再深入 perpsRuntime。本 hook 只做副作用
 * 执行 + 状态持有。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useTradingWriteEntryAction } from "@sigla/account";
import {
  useCancelAllOrdersAction,
  useCancelOrderActions,
  useReadMarkSnapshot,
  type ActiveDialog,
  type Order,
  type PositionActionKind,
  type PositionActionOptions,
  type PositionActionTarget,
} from "@sigla/perps";
import { resolvePositionAction, toFixedPositionTpslCancelSpecs } from "@sigla/perps/shell";
import { useSkipMarketCloseConfirm, useSkipReverseConfirm } from "@sigla/trade-settings";
import {
  ALL_ORDERS_CANCELED,
  CANCELING_ALL_ORDERS,
  CANCELING_ORDER,
  ORDER_CANCELED,
} from "@sigla/trading-kernel/headless";

import { runWithWriteFeedback } from "../writeFeedback";
import { useMarketClose } from "./close/useMarketClose";
import { useReverse } from "./close/useReverse";

export interface PositionActionsController {
  /** 当前激活弹窗（null = 无）。 */
  readonly active: ActiveDialog;
  /** 触发某行动作：内部按 skip 策略决定直接下发或开弹窗。 */
  readonly dispatch: (
    kind: PositionActionKind,
    target: PositionActionTarget,
    options?: PositionActionOptions,
  ) => void;
  /** 关闭当前弹窗。 */
  readonly dismiss: () => void;
  readonly pending: {
    readonly market: boolean;
    readonly reverse: boolean;
    readonly fixedTpsl: boolean;
  };
  readonly pendingFixedTpslOid: number | undefined;
  readonly cancelFixedTpsl: (oid: number) => void;
  readonly cancelAllFixedTpsl: () => void;
}

function cancelFixedTpslErrorText(i18n: I18n, detail: string): string {
  return i18n._(msg`Failed to cancel fixed TP/SL: ${detail}`);
}

function cancelAllFixedTpslErrorText(i18n: I18n, detail: string): string {
  return i18n._(msg`Failed to cancel all fixed TP/SL: ${detail}`);
}

export function usePositionActions(
  existingOrders: ReadonlyArray<Order>,
): PositionActionsController {
  const { i18n } = useLingui();
  const entryAction = useTradingWriteEntryAction();
  const [active, setActive] = useState<ActiveDialog>(null);
  const skipMarketClose = useSkipMarketCloseConfirm();
  const skipReverse = useSkipReverseConfirm();
  const readMarkSnapshot = useReadMarkSnapshot();

  const marketClose = useMarketClose();
  const reverse = useReverse();
  const cancelFixedActionFor = useCancelOrderActions();
  const fixedSpecs =
    active?.kind === "fixedTpsl"
      ? toFixedPositionTpslCancelSpecs(existingOrders, active.target.market)
      : [];
  const cancelAllFixedAction = useCancelAllOrdersAction({
    specs: fixedSpecs,
  });

  const dismiss = (): void => setActive(null);

  const dispatch = (
    kind: PositionActionKind,
    target: PositionActionTarget,
    options?: PositionActionOptions,
  ): void => {
    void entryAction.run().then((outcome) => {
      if (!outcome.ran) return;
      const effect = resolvePositionAction(
        kind,
        target,
        {
          skipMarketClose,
          skipReverse,
          resolveMark: readMarkSnapshot,
        },
        options,
      );
      switch (effect.type) {
        case "open":
          setActive(effect.dialog);
          break;
        case "fireMarketClose":
          marketClose.close({
            position: effect.target.position,
            market: effect.target.market,
            pct: 100,
            mid: effect.mid,
          });
          break;
        case "fireReverse":
          reverse.reverse({
            position: effect.target.position,
            market: effect.target.market,
            mid: effect.mid,
          });
          break;
      }
    });
  };

  return {
    active,
    dispatch,
    dismiss,
    pending: {
      market: marketClose.isPending,
      reverse: reverse.isPending,
      fixedTpsl: cancelFixedActionFor.pendingOid !== undefined || cancelAllFixedAction.isPending,
    },
    pendingFixedTpslOid: cancelFixedActionFor.pendingOid,
    cancelFixedTpsl: (oid) => {
      if (active?.kind !== "fixedTpsl") return;
      const action = cancelFixedActionFor({
        market: active.target.market,
        oid,
      });
      void runWithWriteFeedback(action, {
        loading: i18n._(CANCELING_ORDER),
        success: i18n._(ORDER_CANCELED),
        error: (err) =>
          cancelFixedTpslErrorText(
            i18n,
            err instanceof Error ? err.message : i18n._(msg`Unknown error`),
          ),
      });
    },
    cancelAllFixedTpsl: () => {
      if (active?.kind !== "fixedTpsl") return;
      void runWithWriteFeedback(cancelAllFixedAction, {
        loading: i18n._(CANCELING_ALL_ORDERS),
        success: i18n._(ALL_ORDERS_CANCELED),
        error: (err) =>
          cancelAllFixedTpslErrorText(
            i18n,
            err instanceof Error ? err.message : i18n._(msg`Unknown error`),
          ),
      });
    },
  };
}
