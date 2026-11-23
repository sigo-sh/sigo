import {
  connectOrderTicketPreferences,
  type OrderTicketPreferencesAdapter,
} from "@sigla/trading-kernel";

import type { OutcomeOrderDraft } from "./OutcomeOrderAssessment";
import type { OutcomeOrderTicketPreferences } from "./outcomeOrderTicketReducer";
import {
  dispatchOutcomeOrderTicket,
  outcomeOrderTicketState,
} from "./ticket/outcomeOrderTicketState";

/** ticket 一侧的偏好口：壳 bootstrap 时接上本平台的持久化 adapter（同 spot / perps）。 */
export interface OutcomeOrderPreferencesPort {
  readonly connect: (
    adapter: OrderTicketPreferencesAdapter<OutcomeOrderTicketPreferences>,
  ) => () => void;
}

function preferencesFromDraft(draft: OutcomeOrderDraft): OutcomeOrderTicketPreferences {
  return { timeInForce: draft.tif };
}

export const outcomeOrderPreferencesPort: OutcomeOrderPreferencesPort = {
  connect: (adapter) =>
    connectOrderTicketPreferences(
      {
        restore: (preferences) => {
          dispatchOutcomeOrderTicket({ type: "restorePreferences", preferences }, null);
        },
        subscribe: (listener) =>
          outcomeOrderTicketState.subscribe((state, previousState) => {
            if (state.draft === previousState.draft) return;
            listener(preferencesFromDraft(state.draft), preferencesFromDraft(previousState.draft));
          }),
      },
      adapter,
    ),
};

/** 壳装配：把本平台的下单偏好持久化 adapter 接到 outcome ticket，返回断开函数。 */
export function bindOutcomeOrderTicketPreferences(
  adapter: OrderTicketPreferencesAdapter<OutcomeOrderTicketPreferences>,
): () => void {
  return outcomeOrderPreferencesPort.connect(adapter);
}
