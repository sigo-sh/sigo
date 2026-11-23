import { createStore } from "zustand/vanilla";

import {
  connectOrderTicketPreferences,
  type OrderTicketPreferencesAdapter,
} from "@sigla/trading-kernel";

import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import {
  priceSourceAfterPerpsOrderTicketIntent,
  synchronizePerpsOrderTicketMarket,
  type PerpsOrderTicketMarketInput,
  type PerpsOrderTicketPriceSource,
} from "./perpsOrderTicketPriceDefault";
import {
  reducePerpsOrderTicketWithOutcome,
  sizeUnitForOrderBasis,
  type PerpsOrderTicketDispatchOutcome,
  type PerpsOrderTicketIntent,
  type PerpsOrderTicketPreferences,
  type PerpsOrderTicketTransitionContext,
} from "./perpsOrderTicketReducer";

const INITIAL_ORDER_DRAFT: OrderDraft = {
  side: "buy",
  tab: "limit",
  orderBasis: "size",
  sizeInput: "",
  valueInput: "",
  marginInput: "",
  price: "",
  triggerPrice: "",
  tif: "Gtc",
  reduceOnly: false,
  tpsl: {
    enabled: false,
    tpTriggerPrice: "",
    slTriggerPrice: "",
    tpGain: "",
    slLoss: "",
    amountUnit: "%",
    tpInputSource: "trigger",
    slInputSource: "trigger",
  },
  twapRunningDays: "",
  twapRunningHours: "",
  twapRunningMinutes: "30",
  twapRandomize: false,
  twapAdvancedEnabled: false,
  twapTriggerPrice: "",
  twapMaxPrice: "",
  twapMinPrice: "",
  scaleStartPrice: "",
  scaleEndPrice: "",
  scaleTotalOrders: "",
  scaleSizeSkew: "1",
  trailingRetracement: "",
  trailingRetracementUnit: "percent",
  trailingActivationEnabled: false,
  trailingActivationPrice: "",
};

/** 每侧的提交尝试位（ADR-0107 Addendum B2）：不是壳的 UI 状态，归 ticket。 */
export type OrderTicketAttempts = Readonly<Record<OrderSide, boolean>>;

export const NOT_ATTEMPTED: OrderTicketAttempts = { buy: false, sell: false };

interface OrderTicketStore {
  readonly draft: OrderDraft;
  readonly attempted: OrderTicketAttempts;
  readonly marketCoin: string | null;
  readonly priceSource: PerpsOrderTicketPriceSource;
  readonly dispatch: (
    intent: PerpsOrderTicketIntent,
    context: PerpsOrderTicketTransitionContext | null,
  ) => PerpsOrderTicketDispatchOutcome;
}

export const orderTicketState = createStore<OrderTicketStore>((set) => ({
  draft: INITIAL_ORDER_DRAFT,
  attempted: NOT_ATTEMPTED,
  marketCoin: null,
  priceSource: null,
  dispatch: (intent, context) => {
    let outcome: PerpsOrderTicketDispatchOutcome = {
      status: "accepted",
      changed: false,
      inputFields: [],
    };
    set((state) => {
      const reduction = reducePerpsOrderTicketWithOutcome(state.draft, intent, context);
      outcome = reduction.outcome;
      if (reduction.outcome.status === "rejected") return state;
      const priceSource = priceSourceAfterPerpsOrderTicketIntent({
        current: state,
        nextDraft: reduction.draft,
        intent,
        context,
      });
      // 切 tab（含偏好恢复带来的切换）与提交后清空都让尝试作废。
      const attempted =
        reduction.draft.tab !== state.draft.tab || intent.type === "clearAfterSubmit"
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

export function synchronizeOrderTicketMarket(input: PerpsOrderTicketMarketInput): void {
  orderTicketState.setState((state) => {
    const next = synchronizePerpsOrderTicketMarket(state, input);
    if (next === state) return state;
    // 换市场即草稿重置，尝试随之作废。
    return next.marketCoin === state.marketCoin ? next : { ...next, attempted: NOT_ATTEMPTED };
  });
}

/** 对不可提交草稿的一次提交尝试：置该侧尝试位。 */
export function markOrderTicketAttempted(side: OrderSide): void {
  orderTicketState.setState((state) =>
    state.attempted[side] ? state : { attempted: { ...state.attempted, [side]: true } },
  );
}

/** 该侧提交成功：清掉它的尝试位。 */
export function clearOrderTicketAttempt(side: OrderSide): void {
  orderTicketState.setState((state) =>
    state.attempted[side] ? { attempted: { ...state.attempted, [side]: false } } : state,
  );
}

export function readOrderTicketDraft(): OrderDraft {
  return orderTicketState.getState().draft;
}

export function dispatchOrderTicket(
  intent: PerpsOrderTicketIntent,
  context: PerpsOrderTicketTransitionContext | null,
): PerpsOrderTicketDispatchOutcome {
  return orderTicketState.getState().dispatch(intent, context);
}

/** 测试出口使用：观察草稿引用变化，不发布到 `.` 门。 */
export function subscribeOrderTicketDraft(listener: (draft: OrderDraft) => void): () => void {
  return orderTicketState.subscribe((state, previousState) => {
    if (state.draft !== previousState.draft) listener(state.draft);
  });
}

/** 草稿里可发布的偏好快照；`margin` 档不发布数量单位。 */
function preferencesFromDraft(draft: OrderDraft): Partial<PerpsOrderTicketPreferences> {
  const sizeUnit = sizeUnitForOrderBasis(draft.orderBasis);
  return {
    orderType: draft.tab,
    timeInForce: draft.tif,
    reduceOnly: draft.reduceOnly,
    ...(sizeUnit === null ? {} : { sizeUnit }),
    attachedTpslEnabled: draft.tpsl.enabled,
    twapAdvancedEnabled: draft.twapAdvancedEnabled,
    tpslAmountUnit: draft.tpsl.amountUnit,
  };
}

/** ticket 一侧的偏好口：壳 bootstrap 时接上本平台的持久化 adapter（web / mobile / 测试内存版）。 */
export interface PerpsOrderTicketPreferencesPort {
  readonly connect: (
    adapter: OrderTicketPreferencesAdapter<PerpsOrderTicketPreferences>,
  ) => () => void;
}

export const perpsOrderTicketPreferencesPort: PerpsOrderTicketPreferencesPort = {
  connect: (adapter) =>
    connectOrderTicketPreferences(
      {
        // 恢复不经运行时、无行情上下文：换算不了的部分（已填腿的金额单位）由 reducer 拒绝保持原样。
        restore: (preferences) => {
          dispatchOrderTicket({ type: "restorePreferences", preferences }, null);
        },
        subscribe: (listener) =>
          orderTicketState.subscribe((state, previousState) => {
            if (state.draft === previousState.draft) return;
            listener(preferencesFromDraft(state.draft), preferencesFromDraft(previousState.draft));
          }),
      },
      adapter,
    ),
};

/** 装配期：把本平台的持久化 adapter 接到 perps ticket 偏好口；返回解绑。 */
export function bindPerpsOrderTicketPreferences(
  adapter: OrderTicketPreferencesAdapter<PerpsOrderTicketPreferences>,
): () => void {
  return perpsOrderTicketPreferencesPort.connect(adapter);
}

export function seedOrderTicketDraft(
  partial: Partial<OrderDraft>,
  marketCoin: string | null = null,
): void {
  orderTicketState.setState({
    draft: {
      ...INITIAL_ORDER_DRAFT,
      ...partial,
      ...(partial.tpsl ? { tpsl: { ...INITIAL_ORDER_DRAFT.tpsl, ...partial.tpsl } } : {}),
    },
    attempted: NOT_ATTEMPTED,
    marketCoin,
    priceSource: null,
  });
}
