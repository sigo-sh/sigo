/**
 * 现货写按钮的成品写动作（ADR-0108 决策 3 / 5）。
 *
 * 与永续共用 account 发布的同一个折叠工厂 ⇒ 同一个门在现货与永续给出同一个答案，
 * 交易者不必分市场重新理解一次授权流程。
 *
 * 粒度一个按钮一个 action：下单是**动作 × 侧**，撤单逐行。
 * `submit` 由壳注入（写入点仍是本 context 的写 hook，壳只在外面裹自己的通知通道）。
 */

import { useTradingSigner, useTradingWriteIntent, type TradingWriteAction } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import { useCurrentNetwork } from "@sigla/runtime-registry";

import {
  prepareSpotOpenOrderModify,
  spotOpenOrderModifyBlocker,
  type PrepareSpotOpenOrderModifyInput,
  type SpotModifyOrder,
  type SpotOpenOrderModifyPlan,
} from "../../application/order/modify/prepareSpotOpenOrderModify";
import type { SpotModifyOrderOutcome } from "../../application/order/modify/spotModifyOrderOutcome";
import type {
  SpotPlaceOrderAction,
  UseSpotPlaceOrderActionInput,
} from "../../application/order/spotPlaceOrderAction";
import { spotWritePending } from "../../application/order/spotWritePending";
import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotOpenOrder } from "../../domain/entities/SpotOpenOrder";
import { spotWritePendingKey } from "../../domain/order/spotWritePendingKey";
import { useCancelSpotOrder } from "../hooks/order/useCancelSpotOrder";
import {
  useSpotModifyOrderMutation,
  type SpotModifyOrderMutationVars,
} from "../hooks/order/useSpotModifyOrderMutation";
import { useSpotOrderTicketSelection } from "../hooks/order/useSpotOrderTicketSelection";
import { useTerminateSpotTwap } from "../hooks/order/useTerminateSpotTwap";
import {
  inFlightSpotModifyOrderWrite,
  trackSpotModifyOrderWrite,
  useSpotModifyOrderWrites,
  type UnconfirmedSpotModifyOrderWrite,
} from "../stores/useSpotModifyOrderWrites";

/** 撤单动作侧 blocker 闭集（现货专属词汇）。 */
export type SpotWriteBlocker = "unavailableMarket" | "writerNotReady";

export type {
  SpotPlaceOrderResult,
  SpotPlaceOrderAction,
  SpotPlaceOrderConfirmPayload,
  UseSpotPlaceOrderActionInput,
} from "../../application/order/spotPlaceOrderAction";

export type SpotWriteAction<TResult> = TradingWriteAction<TResult, SpotWriteBlocker>;

export function useSpotPlaceOrderAction({
  ticket,
  side,
  confirmBeforeOrder,
  requestConfirmation,
}: UseSpotPlaceOrderActionInput): SpotPlaceOrderAction {
  const gate = useTradingWriteIntent();
  const publication = useSpotOrderTicketSelection(ticket, (snapshot) => ({
    button: snapshot[side].button,
    reason: snapshot[side].reason,
    isPending: snapshot.isPending,
  }));
  return ticket.runtime.createAction(
    { side, confirmBeforeOrder, requestConfirmation },
    gate,
    publication,
  );
}

/**
 * 逐行撤单：一次取门、按 oid 现折（hook 不能在 map 里调）。
 *
 * **动作自己持有 mutation**——补上现货此前缺的 pending 与结果反馈（永续一直有，现货是
 * fire-and-forget，点下去不知道有没有发出去）。壳只给签名者与反馈回调，拿不到 exchange
 * repository；结果反馈的文案与通道仍归壳（内核 toast-free）。
 *
 * 市场元数据还没到的行撤不了（动作侧无目标 ⇒ 恒禁用）。
 * 不乐观移除：成功后靠 openOrders 的 WS 下一帧自然移除该行。
 */
export function useCancelSpotOrderActions(): (row: {
  readonly oid: number;
  readonly market: SpotMarket | undefined;
}) => SpotWriteAction<void> {
  const intent = useTradingWriteIntent();
  const signer = useTradingSigner();
  const network = useCurrentNetwork();
  const cancel = useCancelSpotOrder(signer);
  const pendingOid = cancel.isPending ? cancel.variables.oid : undefined;

  return (row) => {
    const pending = spotWritePending(
      spotWritePendingKey(network, signer?.accountAddress, "cancel", row.market?.wsCoin, row.oid),
    );
    return createTradingWriteAction<void, SpotWriteBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict:
        row.market === undefined
          ? { canRun: false, reason: "unavailableMarket", unavailable: true }
          : {
              canRun: true,
              run: async () => {
                await cancel.mutateAsync({ market: row.market as SpotMarket, oid: row.oid });
              },
            },
      pending,
      get isPending() {
        return pending.isPending || pendingOid === row.oid;
      },
    });
  };
}

/**
 * 挂单改单（SIGLA-1238）：参数准备 / 校验由 `prepareSpotOpenOrderModify` 完成，壳只把领域命令交给
 * action factory。`run()` 落地 {@link SpotModifyOrderOutcome} 三态——壳拿不到 transport 异常。
 */
export interface ModifySpotOrderActionFactory {
  (row: {
    readonly market: SpotMarket;
    readonly oid: number;
    readonly order: SpotModifyOrder;
  }): SpotWriteAction<SpotModifyOrderOutcome>;
  readonly pendingOid: number | undefined;
  /** 该 oid 上有一次 unknown 的改单还没被权威挂单收敛 —— 期间壳应保持重复提交防护。 */
  readonly isAwaitingConfirmation: (oid: number) => boolean;
  /** 该挂单能否 inline 改单（非 limit / Chase 腿 / tif 不可回传的行不出铅笔）。 */
  readonly canModify: (order: SpotOpenOrder) => boolean;
  /** 一格编辑 → 改单计划（ready / noop / blocked）；ready 的 `order` 交回本工厂发出。 */
  readonly prepare: (input: PrepareSpotOpenOrderModifyInput) => SpotOpenOrderModifyPlan;
}

/**
 * 一笔改单的实际发出口，收敛三条「别重发」：
 *   1. 上一次结果未确认（unknown 未收敛）⇒ 只回放同一 unknown；
 *   2. 同一 oid + 同一 body 已有在飞写 ⇒ 复用那条 promise；
 *   3. 其余情况才真发，并登记为在飞。
 * 抽到组件体外：内含 async 分支，内联会让整个 hook 掉出 React Compiler 的记忆化。
 */
function submitSpotModifyOrder(
  row: SpotModifyOrderMutationVars,
  unconfirmed: Readonly<Record<number, UnconfirmedSpotModifyOrderWrite>>,
  submit: (vars: SpotModifyOrderMutationVars) => Promise<SpotModifyOrderOutcome>,
): Promise<SpotModifyOrderOutcome> {
  const pendingUnknown = unconfirmed[row.oid];
  if (pendingUnknown !== undefined) {
    return Promise.resolve({ kind: "unknown", oid: row.oid, message: pendingUnknown.message });
  }
  const inFlight = inFlightSpotModifyOrderWrite(row.oid, row.order);
  if (inFlight !== undefined) return inFlight;
  return trackSpotModifyOrderWrite(row.oid, row.order, submit(row));
}

export function useModifySpotOrderActions(): ModifySpotOrderActionFactory {
  const intent = useTradingWriteIntent();
  const signer = useTradingSigner();
  const modify = useSpotModifyOrderMutation(signer);
  const unconfirmed = useSpotModifyOrderWrites((s) => s.byOid);

  const actionFor = (row: SpotModifyOrderMutationVars) =>
    createTradingWriteAction<SpotModifyOrderOutcome, SpotWriteBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: {
        canRun: true,
        run: () => submitSpotModifyOrder(row, unconfirmed, modify.mutateAsync),
      },
      isPending: modify.isPending && modify.variables?.oid === row.oid,
    });
  return Object.assign(actionFor, {
    pendingOid: modify.isPending ? modify.variables?.oid : undefined,
    isAwaitingConfirmation: (oid: number) => unconfirmed[oid] !== undefined,
    canModify: (order: SpotOpenOrder) => spotOpenOrderModifyBlocker(order) === null,
    prepare: prepareSpotOpenOrderModify,
  });
}

/** 图表 ✕ 只在签名者就绪时出现；逐行 pending 仍由撤单成品动作负责。 */
export function useSpotChartOrderLineWriteEnabled(): boolean {
  const intent = useTradingWriteIntent();
  const signer = useTradingSigner();
  const action = createTradingWriteAction<void, SpotWriteBlocker>({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict: { canRun: true, run: () => Promise.resolve() },
    isPending: false,
  });
  return signer !== undefined && !action.disabled && action.reason === undefined;
}

export interface TerminateSpotTwapActionFactory {
  (row: {
    readonly twapId: number;
    readonly market: SpotMarket | undefined;
  }): SpotWriteAction<void>;
  readonly pendingTwapId: number | undefined;
}

/** 逐行终止现货 TWAP；mutation 与 pending 归 spot context 所有。 */
export function useTerminateSpotTwapActions(): TerminateSpotTwapActionFactory {
  const intent = useTradingWriteIntent();
  const terminate = useTerminateSpotTwap();
  const signer = useTradingSigner();
  const network = useCurrentNetwork();
  const actionFor = (row: { readonly twapId: number; readonly market: SpotMarket | undefined }) => {
    const market = row.market;
    const pending = spotWritePending(
      spotWritePendingKey(
        network,
        signer?.accountAddress,
        "twapCancel",
        market?.wsCoin,
        row.twapId,
      ),
    );
    return createTradingWriteAction<void, SpotWriteBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: market
        ? { canRun: true, run: () => terminate.mutateAsync({ market, twapId: row.twapId }) }
        : { canRun: false, reason: "unavailableMarket", unavailable: true },
      pending,
      get isPending() {
        return (
          pending.isPending || (terminate.isPending && terminate.variables?.twapId === row.twapId)
        );
      },
    });
  };
  return Object.assign(actionFor, {
    pendingTwapId: terminate.isPending ? terminate.variables?.twapId : undefined,
  });
}
