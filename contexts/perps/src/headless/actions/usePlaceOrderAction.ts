import { useTradingWriteIntent } from "@sigla/account";

import type {
  PerpsPlaceOrderAction,
  PerpsPlaceOrderActionInput,
} from "../../application/order/ticket/perpsPlaceOrderAction";
import { useOrderTicketSelection } from "../hooks/order/useOrderTicketSelection";

export type {
  PerpsPlaceOrderAction,
  PerpsPlaceOrderConfirmPayload,
  PerpsPlaceOrderResult,
} from "../../application/order/ticket/perpsPlaceOrderAction";
export type UsePlaceOrderActionInput = PerpsPlaceOrderActionInput;

export function usePlaceOrderAction({
  ticket,
  ...options
}: UsePlaceOrderActionInput): PerpsPlaceOrderAction {
  const gate = useTradingWriteIntent();
  const publication = useOrderTicketSelection(ticket, (snapshot) => {
    const verdict = snapshot[options.side];
    return { button: verdict.button, reason: verdict.reason, isPending: snapshot.isPending };
  });
  return ticket.runtime.createAction(options, gate, publication);
}
