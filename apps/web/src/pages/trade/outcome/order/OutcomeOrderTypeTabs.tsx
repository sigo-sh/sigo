/**
 * OutcomeOrderTypeTabs —— 订单类型 tab：限价 / 市价（outcome v1 仅这两类）。
 * 皮肤同 perps / spot 的 `orderTypeTabStrip`；底线与 30px 行高由表单首行统一画（稿 09-29：
 * 类型 tab 与买卖 pill 同处一行）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useOutcomeOrderTicketSelection } from "@sigla/outcome";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { ORDER_TYPE_TAB_STRIP } from "../../orderTypeTabStrip";
import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";

export function OutcomeOrderTypeTabs(): JSX.Element {
  const { ticket } = useOutcomeOrderTicketContext();
  const orderType = useOutcomeOrderTicketSelection(ticket, ({ fields }) => fields.orderType);

  return (
    <Tabs
      value={orderType}
      className="h-full"
      onValueChange={(v) => {
        if (v === "limit" || v === "market") {
          ticket.dispatch({ type: "switchOrderType", orderType: v });
        }
      }}
    >
      <TabsList variant="line" className="h-full justify-start gap-4.5">
        <TabsTrigger value="limit" className={ORDER_TYPE_TAB_STRIP.tab}>
          <Trans context="order-type">Limit</Trans>
        </TabsTrigger>
        <TabsTrigger value="market" className={ORDER_TYPE_TAB_STRIP.tab}>
          <Trans context="order-type">Market</Trans>
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
