/**
 * SpotSideToggle —— 买/卖方向选择（顶部 toggle）。
 * 状态绑定层：消费 spot order-ticket，渲染交给 BuySellToggle（滑动 pill 动画）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useSpotOrderTicketSelection } from "@sigla/spot";
import { BuySellToggle } from "@sigla/widgets";

import { useSpotOrderTicketContext } from "../SpotOrderTicketContext";

export function SpotSideToggle(): JSX.Element {
  const { ticket } = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({ side: fields.side }));

  return (
    <BuySellToggle
      side={fields.side}
      onSideChange={(s) => {
        ticket.dispatch({ type: "chooseSide", side: s });
      }}
      buyLabel={<Trans>Buy</Trans>}
      sellLabel={<Trans>Sell</Trans>}
    />
  );
}
