import { createStore } from "zustand/vanilla";

import {
  connectOrderTicketPreferences,
  type OrderTicketPreferencesAdapter,
  type OrderTicketPriceSource,
} from "@sigla/trading-kernel";

import type { SpotOrderDraft } from "./SpotOrderAssessment";
import {
  priceSourceAfterSpotOrderTicketIntent,
  synchronizeSpotOrderTicketMarket,
  type SpotOrderTicketMarketInput,
} from "./spotOrderTicketMarket";
import {
  INITIAL_SPOT_ORDER_DRAFT,
  reduceSpotOrderTicketWithOutcome,
  sizeUnitForSpotOrderBasis,
  type SpotOrderTicketDispatchOutcome,
  type SpotOrderTicketIntent,
  type SpotOrderTicketPreferences,
  type SpotOrderTicketTransitionContext,
} from "./spotOrderTicketReducer";

/** 每侧的提交尝试位（ADR-0107 Addendum B2）：不是壳的 UI 状态，归 ticket。 */
export type SpotOrderTicketAttempts = Readonly<Record<SpotOrderDraft["side"], boolean>>;

export const NOT_ATTEMPTED: SpotOrderTicketAttempts = { buy: false, sell: false };

interface SpotOrderTicketStore {
  readonly draft: SpotOrderDraft;
  readonly attempted: SpotOrderTicketAttempts;
  /** 草稿当前绑定的市场（`SpotMarket.wsCoin`）；null = 尚未绑定。 */
  readonly marketCoin: string | null;
  /** Limit 面 Price 的来源（自动预填 mid / 用户），见 `synchronizeSpotOrderTicketMarket`。 */
  readonly priceSource: OrderTicketPriceSource;
  readonly dispatch: (
    intent: SpotOrderTicketIntent,
    context: SpotOrderTicketTransitionContext | null,
  ) => SpotOrderTicketDispatchOutcome;
}

export const spotOrderTicketState = createStore<SpotOrderTicketStore>((set) => ({
  draft: INITIAL_SPOT_ORDER_DRAFT,
  attempted: NOT_ATTEMPTED,
  marketCoin: null,
  priceSource: null,
  dispatch: (intent, context) => {
    let outcome: SpotOrderTicketDispatchOutcome = {
      status: "accepted",
      changed: false,
      inputFields: [],
    };
    set((state) => {
      const reduction = reduceSpotOrderTicketWithOutcome(state.draft, intent, context);
      outcome = reduction.outcome;
      if (reduction.outcome.status === "rejected") return state;
      const priceSource = priceSourceAfterSpotOrderTicketIntent({
        current: state,
        nextDraft: reduction.draft,
        intent,
        context,
      });
      // 切订单类型（含偏好恢复带来的切换）与提交后清空都让尝试作废。
      const attempted =
        reduction.draft.orderType !== state.draft.orderType || intent.type === "clearAfterSubmit"
          ? NOT_ATTEMPTED
          : state.attempted;
      return reduction.draft === state.draft &&
        priceSource === state.priceSource &&
        attempted === state.attempted
        ? state
        : { draft: reduction.draft, priceSource, attempted };
    });
    return outcome;
  },
}));

/** 把当前市场与 mid 落库到草稿；换市场即作废旧市场的价 / 量（SIGLA-491），Limit 面预填 mid（SIGLA-1105）。 */
export function synchronizeSpotOrderTicketMarketDraft(input: SpotOrderTicketMarketInput): void {
  spotOrderTicketState.setState((state) => {
    const next = synchronizeSpotOrderTicketMarket(state, input);
    if (next === state) return state;
    // 换市场即草稿重置，尝试随之作废。
    return next.marketCoin === state.marketCoin ? next : { ...next, attempted: NOT_ATTEMPTED };
  });
}

/** 对不可提交草稿的一次提交尝试：置该侧尝试位。 */
export function markSpotOrderTicketAttempted(side: SpotOrderDraft["side"]): void {
  spotOrderTicketState.setState((state) =>
    state.attempted[side] ? state : { attempted: { ...state.attempted, [side]: true } },
  );
}

/** 该侧提交成功：清掉它的尝试位。 */
export function clearSpotOrderTicketAttempt(side: SpotOrderDraft["side"]): void {
  spotOrderTicketState.setState((state) =>
    state.attempted[side] ? { attempted: { ...state.attempted, [side]: false } } : state,
  );
}

export function readSpotOrderTicketDraft(): SpotOrderDraft {
  return spotOrderTicketState.getState().draft;
}

export function dispatchSpotOrderTicket(
  intent: SpotOrderTicketIntent,
  context: SpotOrderTicketTransitionContext | null,
): SpotOrderTicketDispatchOutcome {
  return spotOrderTicketState.getState().dispatch(intent, context);
}

export function subscribeSpotOrderTicketDraft(
  listener: (draft: SpotOrderDraft) => void,
): () => void {
  return spotOrderTicketState.subscribe((state, previousState) => {
    if (state.draft !== previousState.draft) listener(state.draft);
  });
}

function preferencesFromDraft(draft: SpotOrderDraft): SpotOrderTicketPreferences {
  return {
    orderType: draft.orderType,
    timeInForce: draft.orderType === "scale" ? draft.scaleTif : draft.tif,
    sizeUnit: sizeUnitForSpotOrderBasis(draft.orderBasis),
  };
}

/** ticket 一侧的偏好口：壳 bootstrap 时接上本平台的持久化 adapter（web / mobile / 测试内存版）。 */
export interface SpotOrderTicketPreferencesPort {
  readonly connect: (
    adapter: OrderTicketPreferencesAdapter<SpotOrderTicketPreferences>,
  ) => () => void;
}

export const spotOrderTicketPreferencesPort: SpotOrderTicketPreferencesPort = {
  connect: (adapter) =>
    connectOrderTicketPreferences(
      {
        restore: (preferences) => {
          dispatchSpotOrderTicket({ type: "restorePreferences", preferences }, null);
        },
        subscribe: (listener) =>
          spotOrderTicketState.subscribe((state, previousState) => {
            if (state.draft === previousState.draft) return;
            listener(preferencesFromDraft(state.draft), preferencesFromDraft(previousState.draft));
          }),
      },
      adapter,
    ),
};

/** 装配期：把本平台的持久化 adapter 接到 spot ticket 偏好口；返回解绑。 */
export function bindSpotOrderTicketPreferences(
  adapter: OrderTicketPreferencesAdapter<SpotOrderTicketPreferences>,
): () => void {
  return spotOrderTicketPreferencesPort.connect(adapter);
}

export function seedSpotOrderTicketDraft(
  partial: Partial<SpotOrderDraft>,
  marketCoin: string | null = null,
): void {
  spotOrderTicketState.setState({
    draft: { ...INITIAL_SPOT_ORDER_DRAFT, ...partial },
    attempted: NOT_ATTEMPTED,
    marketCoin,
    priceSource: null,
  });
}
