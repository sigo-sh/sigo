/**
 * `SpotOrderTypeTabs` —— 订单类型 tab：市价 / 限价 / Pro▾ ··· ⓘ。皮肤走 `orderTypeTabStrip`、ⓘ 走 `OrderTypeHelpTip`。
 * Pro 只展示完整可用能力，并保持官方 Chase / Scale / TWAP 的相对顺序
 *（官方现货 `Pro ▾` 恰为这三项，无 Stop/Take）；末项 Learn More 开「About Order Types」弹窗，
 * 不是订单类型、不改 ticket。
 */
import { useState, type JSX } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import { useSpotOrderTicketSelection, type SpotOrderTypeTab } from "@sigla/spot";
import { cn } from "@sigla/uikit/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { AboutOrderTypesDialog } from "../../AboutOrderTypesDialog";
import { OrderTypeHelpTip } from "../../OrderTypeHelpTip";
import { ORDER_TYPE_TAB_STRIP } from "../../orderTypeTabStrip";
import { SPOT_ORDER_TYPE_TEST_ID } from "../../orderTypeTestIds";
import { useSpotOrderTicketContext } from "../SpotOrderTicketContext";

const LABEL: Record<SpotOrderTypeTab, MessageDescriptor> = {
  limit: msg({ message: "Limit", context: "order-type" }),
  market: msg({ message: "Market", context: "order-type" }),
  scale: msg`Scale`,
  twap: msg`TWAP`,
  chase: msg`Chase`,
};

const ADVANCED_ORDER_TYPES: ReadonlyArray<SpotOrderTypeTab> = ["chase", "scale", "twap"];

/** 弹窗 tab 顺序 = tab 行（Market、Limit）+ Pro 下拉。 */
const ABOUT_DIALOG_ORDER_TYPES: ReadonlyArray<SpotOrderTypeTab> = [
  "market",
  "limit",
  ...ADVANCED_ORDER_TYPES,
];

export function SpotOrderTypeTabs(): JSX.Element {
  const { i18n } = useLingui();
  const { ticket } = useSpotOrderTicketContext();
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    orderType: fields.orderType,
  }));
  const orderType = fields.orderType;
  const isAdvancedOrder = ADVANCED_ORDER_TYPES.includes(orderType);
  // line tabs 只管 limit/market；Pro 单激活时给空值让两 trigger 都非 active。
  const tabsValue = orderType === "limit" || orderType === "market" ? orderType : "";

  return (
    <>
      <Tabs
        value={tabsValue}
        onValueChange={(v) => {
          ticket.dispatch({ type: "switchOrderType", orderType: v as SpotOrderTypeTab });
        }}
      >
        {/* 稿：Market | Limit | Pro▾ 左靠齐，ⓘ 靠右 */}
        <TabsList variant="line" className={ORDER_TYPE_TAB_STRIP.list}>
          <TabsTrigger
            value="market"
            data-testid={SPOT_ORDER_TYPE_TEST_ID.market}
            className={ORDER_TYPE_TAB_STRIP.tab}
          >
            <Trans context="order-type">Market</Trans>
          </TabsTrigger>
          <TabsTrigger
            value="limit"
            data-testid={SPOT_ORDER_TYPE_TEST_ID.limit}
            className={ORDER_TYPE_TAB_STRIP.tab}
          >
            <Trans context="order-type">Limit</Trans>
          </TabsTrigger>
          <DropdownMenu>
            <DropdownMenuTrigger
              data-testid={SPOT_ORDER_TYPE_TEST_ID.pro}
              className={cn(
                ORDER_TYPE_TAB_STRIP.proTrigger,
                isAdvancedOrder
                  ? ORDER_TYPE_TAB_STRIP.proTriggerActive
                  : ORDER_TYPE_TAB_STRIP.proTriggerIdle,
              )}
            >
              {isAdvancedOrder ? i18n._(LABEL[orderType]) : i18n._(msg`Pro`)}
              <ChevronDown className={ORDER_TYPE_TAB_STRIP.proChevron} aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              data-testid="spot-pro-menu"
              align="end"
              className={ORDER_TYPE_TAB_STRIP.proMenu}
            >
              <DropdownMenuGroup>
                {ADVANCED_ORDER_TYPES.map((t) => (
                  <DropdownMenuItem
                    key={t}
                    data-testid={SPOT_ORDER_TYPE_TEST_ID[t]}
                    selected={orderType === t}
                    onSelect={() => {
                      ticket.dispatch({ type: "switchOrderType", orderType: t });
                    }}
                  >
                    {i18n._(LABEL[t])}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuItem
                data-testid={SPOT_ORDER_TYPE_TEST_ID.learnMore}
                onSelect={() => {
                  setIsAboutOpen(true);
                }}
              >
                <Trans>Learn More</Trans>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <OrderTypeHelpTip orderType={orderType} title={i18n._(LABEL[orderType])} />
        </TabsList>
      </Tabs>
      <AboutOrderTypesDialog
        open={isAboutOpen}
        onOpenChange={setIsAboutOpen}
        orderTypes={ABOUT_DIALOG_ORDER_TYPES.map((type) => ({ type, label: i18n._(LABEL[type]) }))}
        currentType={orderType}
      />
    </>
  );
}
