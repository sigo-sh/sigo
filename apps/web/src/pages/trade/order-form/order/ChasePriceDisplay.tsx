import type { JSX } from "react";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";

import { ChasePriceInfoRow } from "@/account/components/account-activity/chase/ChasePriceInfoRow";

import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

export function ChasePriceDisplay({ market }: { readonly market: PerpMarket }): JSX.Element {
  const { ticket } = usePerpsOrderTicketContext();
  const chasePrice = useOrderTicketSelection(ticket, (view) => view.fields.chasePrice);
  // chasePrice 已由 perps 内核按 side 对齐到合法 tick；这里只补尾零 + 千分位。
  const price =
    chasePrice === null
      ? "—"
      : market.formatOfficialPriceFormattedForDisplay(chasePrice, chasePrice);

  return <ChasePriceInfoRow price={price} testId="chase-price-display" />;
}
