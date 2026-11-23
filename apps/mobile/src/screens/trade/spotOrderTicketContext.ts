import { createContext, useContext } from "react";

import type { ChaseBoundaryDraft, ChaseBoundaryPreference } from "@sigla/perps";
import { bindChaseBoundaryDraft } from "@sigla/perps/shell";
import {
  useSpotOrderTicketSelection,
  type SpotMarket,
  type SpotOrderTicketController,
} from "@sigla/spot";

export const SpotOrderTicketContext = createContext<SpotOrderTicketController | null>(null);
export const SpotOrderTicketInteractionIdentityContext = createContext<string | null>(null);

/** Chase 距离草稿的壳内偏好 + 当前市场；side / bbo 由 ticket 现读，不在 context 里冻结。 */
export const SpotChaseBoundaryContext = createContext<{
  readonly preference: ChaseBoundaryPreference;
  readonly market: SpotMarket;
} | null>(null);

export function useSpotOrderTicketContext(): SpotOrderTicketController {
  const ticket = useContext(SpotOrderTicketContext);
  if (ticket === null) throw new Error("Spot order ticket provider is missing");
  return ticket;
}

export function useSpotOrderTicketInteractionIdentity(): string {
  const identity = useContext(SpotOrderTicketInteractionIdentityContext);
  if (identity === null) throw new Error("Spot order ticket provider is missing");
  return identity;
}

/** 与 perps 的 `usePerpsChaseBoundary` 同形：偏好在 context，换算参照从 ticket 现读。 */
export function useSpotChaseBoundary(): ChaseBoundaryDraft {
  const context = useContext(SpotChaseBoundaryContext);
  const ticket = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    bbo: fields.bbo,
  }));
  if (context === null) throw new Error("Spot order ticket provider is missing");
  return bindChaseBoundaryDraft(context.preference, { market: context.market, ...fields });
}
