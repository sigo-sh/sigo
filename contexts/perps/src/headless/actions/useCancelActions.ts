/**
 * 撤单、改单、Close All 与终止 TWAP 的成品语义写动作。
 *
 * 壳只提供领域目标（oid / specs / position 等），真实 mutation、签名、pending 与失效策略
 * 全部由 context 持有。逐行入口返回 action factory，避免在列表中调用 hook。
 */
import { useState } from "react";

import {
  useTradingWriteIntent,
  type TradingWriteAction,
  type WriteActionVerdict,
} from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";

import type { CloseAllItem, CloseAllMode } from "../../application/order/close/closeAll";
import type { PerpsCloseAllReceipt } from "../../application/order/close/closeAllReceipt";
import type { ModifyOrder } from "../../application/order/modify/modifyOrderBody";
import type { ModifyOrderOutcome } from "../../application/order/modify/modifyOrderOutcome";
import type { CancelSpec } from "../../application/order/modify/openOrdersSelectors";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import { useCancelAllOrders } from "../hooks/order/useCancelAllOrders";
import { useCancelOrder } from "../hooks/order/useCancelOrder";
import {
  useModifyOrderMutation,
  type ModifyOrderMutationVars,
} from "../hooks/order/useModifyOrderMutation";
import { useTerminateTwap } from "../hooks/order/useTerminateTwap";
import { useCloseAllPositions } from "../hooks/position/useCloseAllPositions";
import {
  inFlightModifyOrderWrite,
  trackModifyOrderWrite,
  useModifyOrderWrites,
  type UnconfirmedModifyOrderWrite,
} from "../stores/useModifyOrderWrites";

/**
 * 撤单类动作的 blocker 闭集（perps 专属词汇）。`awaitingConfirmation`：上一次 Close All 结果不明
 * （受理的腿可能已成交），本确认面锁提交（ADR-0204 `verify`）。
 */
export type CancelBlocker = "noOrders" | "noPositions" | "awaitingConfirmation";

export type PerpsCancelAction<TResult = void> = TradingWriteAction<TResult, CancelBlocker>;

/** 逐行撤单。只有当前 mutation 对应的行进入 pending。 */
export interface CancelOrderActionFactory {
  (row: { readonly market: PerpMarket; readonly oid: number }): PerpsCancelAction;
  readonly pendingOid: number | undefined;
}

export function useCancelOrderActions(): CancelOrderActionFactory {
  const intent = useTradingWriteIntent();
  const cancel = useCancelOrder();

  const actionFor = (row: { readonly market: PerpMarket; readonly oid: number }) =>
    createTradingWriteAction<void, CancelBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: { canRun: true, run: () => cancel.mutateAsync(row) },
      isPending: cancel.isPending && cancel.variables?.oid === row.oid,
    });
  return Object.assign(actionFor, {
    pendingOid: cancel.isPending ? cancel.variables?.oid : undefined,
  });
}

/** 批量撤单：空 specs 是动作侧不可用，其余门与 mutation 均在 context 内折叠。 */
export function useCancelAllOrdersAction(input: {
  readonly specs: ReadonlyArray<CancelSpec>;
}): PerpsCancelAction {
  const intent = useTradingWriteIntent();
  const cancel = useCancelAllOrders();
  const verdict: WriteActionVerdict<void, CancelBlocker> =
    input.specs.length > 0
      ? { canRun: true, run: () => cancel.mutateAsync({ specs: input.specs }) }
      : { canRun: false, reason: "noOrders", unavailable: true };

  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending: cancel.isPending,
  });
}

/**
 * Close All：空持仓是动作侧不可用，mid 快照与批量提交由内部 hook 持有。`run()` 落地的是
 * {@link PerpsCloseAllReceipt}（ADR-0311）——离线 / 写口未就绪 / 抛错都已折进回执，壳只呈现。
 *
 * 回执 `unknown`（受理的腿可能已成交）后锁成 `awaitingConfirmation`：再点就是第二次整批 reduce-only，
 * 与 SIG-26..29 同口径（ADR-0204 `verify` = 留面锁提交）。锁归 `surface`（一次确认面的身份）：
 * 壳每次打开确认面换一个 `surface`，重开即解；不传则锁随调用组件的生命周期（面即组件时用）。
 */
export function useCloseAllPositionsAction(input: {
  readonly items: ReadonlyArray<CloseAllItem>;
  readonly mode?: CloseAllMode;
  readonly surface?: unknown;
}): PerpsCancelAction<PerpsCloseAllReceipt> {
  const intent = useTradingWriteIntent();
  const close = useCloseAllPositions();
  const mode = input.mode ?? "market";
  const { surface } = input;
  const [locked, setLocked] = useState<{ readonly surface: unknown } | null>(null);
  const awaitingConfirmation = locked !== null && locked.surface === surface;
  const verdict: WriteActionVerdict<PerpsCloseAllReceipt, CancelBlocker> =
    input.items.length === 0
      ? { canRun: false, reason: "noPositions", unavailable: true }
      : awaitingConfirmation
        ? { canRun: false, reason: "awaitingConfirmation" }
        : {
            canRun: true,
            run: () =>
              close.closeAll(input.items, mode).then((receipt) => {
                if (receipt.status === "unknown") setLocked({ surface });
                return receipt;
              }),
          };

  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending: close.isPending,
  });
}

/**
 * 挂单改单：参数准备/校验完成后，壳只把领域命令交给 action factory。
 *
 * `run()` 落地的是 {@link ModifyOrderOutcome} 三态（accepted / rejected / unknown，SIGLA-514）——
 * 壳拿不到 transport 异常，也就不可能各自去猜「这次到底改进去没有」。
 */
export interface ModifyOrderActionFactory {
  (row: {
    readonly market: PerpMarket;
    readonly oid: number;
    readonly order: ModifyOrder;
  }): PerpsCancelAction<ModifyOrderOutcome>;
  readonly pendingOid: number | undefined;
  /**
   * 该 oid 上有一次 unknown 的改单还没被权威挂单收敛 —— 期间壳应保持重复提交防护
   * （再点 `run()` 只会原样回放同一个 unknown，不会发第二个 `modify`）。
   */
  readonly isAwaitingConfirmation: (oid: number) => boolean;
}

/**
 * 一笔改单的实际发出口，收敛三条「别重发」：
 *   1. 上一次结果未确认（unknown 未收敛）⇒ 只回放同一 unknown。权威投影收敛前重发，很可能
 *      把一笔**已经生效**的改动再改一次。
 *   2. 同一 oid 已有在飞写 ⇒ 复用那条 promise（`isPending` 是渲染期快照，挡不住同一帧的第二下，
 *      也挡不住表内铅笔与图表拖线两个入口的并发点击）。
 *   3. 其余情况才真发，并登记为在飞。
 * 抽到组件体外：内含 async 分支，内联会让整个 hook 掉出 React Compiler 的记忆化。
 */
function submitModifyOrder(
  row: ModifyOrderMutationVars,
  unconfirmed: Readonly<Record<number, UnconfirmedModifyOrderWrite>>,
  submit: (vars: ModifyOrderMutationVars) => Promise<ModifyOrderOutcome>,
): Promise<ModifyOrderOutcome> {
  const pendingUnknown = unconfirmed[row.oid];
  if (pendingUnknown !== undefined) {
    return Promise.resolve({ kind: "unknown", oid: row.oid, message: pendingUnknown.message });
  }
  // 去重键含完整 body：同一份草稿的第二下才算重复，换了价 / 换了量就该各发各的
  // （否则拖线那一路会拿到表格那一路的结果，报「已改到拖动价」而拖动价根本没发出去）。
  const inFlight = inFlightModifyOrderWrite(row.oid, row.order);
  if (inFlight !== undefined) return inFlight;
  return trackModifyOrderWrite(row.oid, row.order, submit(row));
}

export function useModifyOrderActions(): ModifyOrderActionFactory {
  const intent = useTradingWriteIntent();
  const modify = useModifyOrderMutation();
  const unconfirmed = useModifyOrderWrites((s) => s.byOid);

  const actionFor = (row: ModifyOrderMutationVars) =>
    createTradingWriteAction<ModifyOrderOutcome, CancelBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: {
        canRun: true,
        run: () => submitModifyOrder(row, unconfirmed, modify.mutateAsync),
      },
      isPending: modify.isPending && modify.variables?.oid === row.oid,
    });
  return Object.assign(actionFor, {
    pendingOid: modify.isPending ? modify.variables?.oid : undefined,
    isAwaitingConfirmation: (oid: number) => unconfirmed[oid] !== undefined,
  });
}

/** 终止 TWAP：市场未解析时该行不可用；成功后仍由 WS 权威帧移除。 */
export interface TerminateTwapActionFactory {
  (row: { readonly market: PerpMarket | undefined; readonly twapId: number }): PerpsCancelAction;
  readonly pendingTwapId: number | undefined;
}

export function useTerminateTwapActions(): TerminateTwapActionFactory {
  const intent = useTradingWriteIntent();
  const terminate = useTerminateTwap();

  const actionFor = (row: { readonly market: PerpMarket | undefined; readonly twapId: number }) => {
    const market = row.market;
    return createTradingWriteAction<void, CancelBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: market
        ? {
            canRun: true,
            run: () => terminate.mutateAsync({ market, twapId: row.twapId }),
          }
        : { canRun: false, reason: "noOrders", unavailable: true },
      isPending: terminate.isPending && terminate.variables?.twapId === row.twapId,
    });
  };
  return Object.assign(actionFor, {
    pendingTwapId: terminate.isPending ? terminate.variables?.twapId : undefined,
  });
}

/** TradingView 订单线拿不到逐个 React action，故发布与 action 同源的整块交互开关。 */
export function useChartOrderLineWriteEnabled(): boolean {
  const intent = useTradingWriteIntent();
  return !createTradingWriteAction<void, CancelBlocker>({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict: { canRun: true, run: () => Promise.resolve() },
    isPending: false,
  }).disabled;
}
