import { createStore } from "zustand/vanilla";

import type { OutcomeOrderDraft } from "../OutcomeOrderAssessment";
import {
  reduceOutcomeOrderTicket,
  type OutcomeOrderTicketIntent,
  type OutcomeOrderTicketTransitionContext,
} from "../outcomeOrderTicketReducer";

const INITIAL_OUTCOME_ORDER_DRAFT: OutcomeOrderDraft = {
  side: "buy",
  outcomeSide: "yes",
  orderType: "limit",
  // 与 outcomeOrderBasisFor(limit, buy) 一致：限价按份额。
  orderBasis: "size",
  sizeInput: "",
  valueInput: "",
  price: "",
  tif: "Gtc",
};

/** 每侧的提交尝试位（ADR-0107 Addendum B2）：不是壳的 UI 状态，归 ticket。 */
export type OutcomeOrderTicketAttempts = Readonly<Record<OutcomeOrderDraft["side"], boolean>>;

export const NOT_ATTEMPTED: OutcomeOrderTicketAttempts = { buy: false, sell: false };

interface OutcomeOrderTicketStore {
  readonly draft: OutcomeOrderDraft;
  readonly attempted: OutcomeOrderTicketAttempts;
  readonly dispatch: (
    intent: OutcomeOrderTicketIntent,
    context: OutcomeOrderTicketTransitionContext | null,
  ) => boolean;
}

export const outcomeOrderTicketState = createStore<OutcomeOrderTicketStore>((set) => ({
  draft: INITIAL_OUTCOME_ORDER_DRAFT,
  attempted: NOT_ATTEMPTED,
  dispatch: (intent, context) => {
    let changed = false;
    set((state) => {
      const draft = reduceOutcomeOrderTicket(state.draft, intent, context);
      changed = draft !== state.draft;
      // 切订单类型与提交后清空（含换市场 / 快捷单进出时的重置）都让尝试作废。
      const attempted =
        draft.orderType !== state.draft.orderType || intent.type === "clearAfterSubmit"
          ? NOT_ATTEMPTED
          : state.attempted;
      return changed || attempted !== state.attempted ? { draft, attempted } : state;
    });
    return changed;
  },
}));

export function readOutcomeOrderTicketAttempts(): OutcomeOrderTicketAttempts {
  return outcomeOrderTicketState.getState().attempted;
}

/** 对不可提交草稿的一次提交尝试：置该侧尝试位。 */
export function markOutcomeOrderTicketAttempted(side: OutcomeOrderDraft["side"]): void {
  outcomeOrderTicketState.setState((state) =>
    state.attempted[side] ? state : { attempted: { ...state.attempted, [side]: true } },
  );
}

/** 该侧提交被受理：清掉它的尝试位。 */
export function clearOutcomeOrderTicketAttempt(side: OutcomeOrderDraft["side"]): void {
  outcomeOrderTicketState.setState((state) =>
    state.attempted[side] ? { attempted: { ...state.attempted, [side]: false } } : state,
  );
}

export function readOutcomeOrderTicketDraft(): OutcomeOrderDraft {
  return outcomeOrderTicketState.getState().draft;
}

export function dispatchOutcomeOrderTicket(
  intent: OutcomeOrderTicketIntent,
  context: OutcomeOrderTicketTransitionContext | null,
): boolean {
  return outcomeOrderTicketState.getState().dispatch(intent, context);
}

export function subscribeOutcomeOrderTicketDraft(
  listener: (draft: OutcomeOrderDraft) => void,
): () => void {
  return outcomeOrderTicketState.subscribe((state, previousState) => {
    if (state.draft !== previousState.draft) listener(state.draft);
  });
}

export function seedOutcomeOrderTicketDraft(partial: Partial<OutcomeOrderDraft>): void {
  outcomeOrderTicketState.setState({
    draft: { ...INITIAL_OUTCOME_ORDER_DRAFT, ...partial },
    attempted: NOT_ATTEMPTED,
  });
}
