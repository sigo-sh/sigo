/**
 * OutcomeSideToggle —— 买/卖方向选择（表单首行右侧的紧凑 pill，jojo 稿 09-29）。
 * 买入=开仓（付 quoteToken）；卖出=平仓（卖所持 share，不能裸卖空）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useOutcomeOrderTicketSelection } from "@sigla/outcome";
import { BuySellToggle } from "@sigla/widgets";

import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";

export function OutcomeSideToggle(): JSX.Element {
  const { ticket } = useOutcomeOrderTicketContext();
  const side = useOutcomeOrderTicketSelection(ticket, ({ fields }) => fields.side);

  return (
    <BuySellToggle
      side={side}
      onSideChange={(s) => {
        ticket.dispatch({ type: "chooseSide", side: s });
      }}
      buyLabel={<Trans>Buy</Trans>}
      sellLabel={<Trans>Sell</Trans>}
      size="sm"
      className="w-28 shrink-0"
    />
  );
}
