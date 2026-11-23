import { useState } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

import { selectOutcomeCoin } from "@sigla/outcome/shell";
import { selectPerpMarket } from "@sigla/perps/shell";
import type { MarketKind, TradeLocator } from "@sigla/shared-kernel";
import { selectSpotMarket } from "@sigla/spot/shell";

/**
 * 交易目标 = kernel 交易定位串（ADR-0180）：三类市场同一形状，定位串的规范化 / 回落归各 context
 * reconciler。交易屏三类市场都承载；看图面（K 线）仍只有 perp / spot；outcome 的概率图在其完整详情屏（`outcomeTradeEntry.outcomeDetailHref`）。
 */
export type TradeTarget = TradeLocator;
export type TradeTargetKind = MarketKind;
export type TradeSurfaceTarget = Extract<TradeTarget, { readonly kind: TradeTargetKind }>;

interface TradeTargetState {
  readonly kind: TradeTargetKind;
}

interface TradeTargetSelectionDeps {
  readonly selectPerp: (coin: string) => void;
  readonly selectSpot: (locator: string) => void;
  readonly selectOutcome: (locator: string) => void;
}

interface OpenTradeTargetEffects {
  readonly openTrade: () => void;
  /** 提供时优先于 openTrade：选完跳详情页（perp / spot 为 Chart 屏）而非直接进下单页。 */
  readonly openDetail?: () => void;
  /** 当前屏自己就能渲染新市场（chart 屏两种市场类型都渲染）时置真：选完留在原屏，不跳 Trade tab。 */
  readonly keepSurface?: boolean;
}

export interface TradeTargetSelection {
  readonly store: StoreApi<TradeTargetState>;
  readonly getKind: () => TradeTargetKind;
  readonly selectKind: (kind: TradeTargetKind) => void;
  readonly select: (target: TradeSurfaceTarget) => void;
  readonly open: (target: TradeSurfaceTarget, effects: OpenTradeTargetEffects) => void;
}

export function createTradeTargetSelection(
  deps: TradeTargetSelectionDeps,
  store: StoreApi<TradeTargetState> = createTradeTargetStore(),
): TradeTargetSelection {
  const selectKind = (kind: TradeTargetKind): void => {
    if (store.getState().kind === kind) return;
    store.setState({ kind });
  };

  const select = (target: TradeSurfaceTarget): void => {
    switch (target.kind) {
      case "perp":
        deps.selectPerp(target.locator);
        break;
      case "spot":
        deps.selectSpot(target.locator);
        break;
      case "outcome":
        deps.selectOutcome(target.locator);
        break;
      default: {
        const exhaustive: never = target;
        return exhaustive;
      }
    }
    store.setState({ kind: target.kind });
  };

  const open = (target: TradeSurfaceTarget, effects: OpenTradeTargetEffects): void => {
    select(target);
    if (effects.keepSurface) return;
    if (effects.openDetail) effects.openDetail();
    else effects.openTrade();
  };

  return { store, getKind: () => store.getState().kind, selectKind, select, open };
}

function createTradeTargetStore(): StoreApi<TradeTargetState> {
  return createStore<TradeTargetState>(() => ({ kind: "perp" }));
}

/** 交易面当前市场类型：全 App 一份（选择动作由 {@link useTradeTargetSelection} 在组件里取）。 */
const tradeTargetStore = createTradeTargetStore();

/**
 * 选市场 / 选完进交易面（或详情）的动作：组件顶层取它，再交给点击回调。perp / spot / outcome 的写入口都是
 * `/shell` 普通函数（ADR-0323 §5：包根只出 hook）。
 */
export function useTradeTargetSelection(): Pick<TradeTargetSelection, "select" | "open"> {
  // 各 context 的写入口都是稳定引用：组件寿命内只装配一次，effect 依赖里放它不会每帧重跑。
  const [selection] = useState(() => {
    const { select, open } = createTradeTargetSelection(
      {
        selectPerp: selectPerpMarket,
        selectSpot: selectSpotMarket,
        selectOutcome: (locator) => selectOutcomeCoin(locator),
      },
      tradeTargetStore,
    );
    return { select, open };
  });
  return selection;
}

export function useTradeTargetKind(): TradeTargetKind {
  return useStore(tradeTargetStore, (state) => state.kind);
}

export function selectTradeTargetKind(kind: TradeTargetKind): void {
  if (tradeTargetStore.getState().kind === kind) return;
  tradeTargetStore.setState({ kind });
}
