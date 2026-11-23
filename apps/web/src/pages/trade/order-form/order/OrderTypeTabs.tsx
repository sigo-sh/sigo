/**
 * `OrderTypeTabs` —— 订单类型 tab：市价 / 限价 / Pro▾ ··· ⓘ。
 * uikit Tabs `line` variant（透明 + 底部下划线指示器），皮肤走 `orderTypeTabStrip`、ⓘ 走 `OrderTypeHelpTip`。
 * Pro 下拉含 Chase / Scale / Stop Limit / Stop Market / Take Limit / Take Market / Trailing Stop /
 * TWAP，顺序与官方 8 项逐项对齐，均已接统一写路径；末项 Learn More 开「About Order Types」弹窗，
 * 不是订单类型、不改 ticket。
 */
import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import { useOrderTicketSelection, type OrderTypeTab } from "@sigla/perps";
import { cn } from "@sigla/uikit/lib/utils";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent, FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { AboutOrderTypesDialog } from "../../AboutOrderTypesDialog";
import { OrderTypeHelpTip } from "../../OrderTypeHelpTip";
import { ORDER_TYPE_TAB_STRIP } from "../../orderTypeTabStrip";
import { PERPS_ORDER_TYPE_TEST_ID } from "../../orderTypeTestIds";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

const CONDITIONAL = [
  "chase",
  "scale",
  "stopLimit",
  "stopMarket",
  "takeLimit",
  "takeMarket",
  "trailingStop",
  "twap",
] as const satisfies ReadonlyArray<OrderTypeTab>;

/** 弹窗 tab 顺序 = tab 行（Market、Limit）+ Pro 下拉。 */
const ABOUT_DIALOG_ORDER_TYPES = [
  "market",
  "limit",
  ...CONDITIONAL,
] as const satisfies ReadonlyArray<OrderTypeTab>;

export function OrderTypeTabs(): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const fields = useOrderTicketSelection(ticket, (view) => ({ tab: view.fields.tab }));
  const tab = fields.tab;
  const isConditional = CONDITIONAL.includes(tab);
  // line tabs 只管 limit/market；条件单激活时给空值让两 trigger 都非 active，下拉自带激活样式。
  const tabsValue = tab === "limit" || tab === "market" ? tab : "";
  const label: Record<OrderTypeTab, string> = {
    limit: t({ message: "Limit", context: "order-type" }),
    market: t({ message: "Market", context: "order-type" }),
    stopLimit: t`Stop Limit`,
    stopMarket: t`Stop Market`,
    takeLimit: t`Take Limit`,
    takeMarket: t`Take Market`,
    scale: "Scale",
    trailingStop: t`Trailing Stop`,
    twap: "TWAP",
    chase: t({ message: "Chase", context: "order-type" }),
  };

  return (
    <>
      <Tabs
        value={tabsValue}
        onValueChange={(v) => {
          ticket.dispatch({ type: "switchOrderType", orderType: v as OrderTypeTab });
        }}
      >
        {/* 稿：Market | Limit | Pro▾ 左靠齐，ⓘ 靠右 */}
        <FlatTabsList variant="line" className={ORDER_TYPE_TAB_STRIP.list}>
          <TabsTrigger
            value="market"
            data-testid={PERPS_ORDER_TYPE_TEST_ID.market}
            className={ORDER_TYPE_TAB_STRIP.tab}
          >
            <Trans context="order-type">Market</Trans>
          </TabsTrigger>
          <TabsTrigger
            value="limit"
            data-testid={PERPS_ORDER_TYPE_TEST_ID.limit}
            className={ORDER_TYPE_TAB_STRIP.tab}
          >
            <Trans context="order-type">Limit</Trans>
          </TabsTrigger>
          <DropdownMenu>
            <DropdownMenuTrigger
              data-testid={PERPS_ORDER_TYPE_TEST_ID.pro}
              className={cn(
                ORDER_TYPE_TAB_STRIP.proTrigger,
                isConditional
                  ? ORDER_TYPE_TAB_STRIP.proTriggerActive
                  : ORDER_TYPE_TAB_STRIP.proTriggerIdle,
              )}
            >
              {isConditional ? label[tab] : t`Pro`}
              <ChevronDown className={ORDER_TYPE_TAB_STRIP.proChevron} aria-hidden="true" />
            </DropdownMenuTrigger>
            <FlatDropdownMenuContent align="end" className={ORDER_TYPE_TAB_STRIP.proMenu}>
              {CONDITIONAL.map((type) => (
                <DropdownMenuItem
                  key={type}
                  data-testid={PERPS_ORDER_TYPE_TEST_ID[type]}
                  selected={tab === type}
                  onSelect={() => {
                    ticket.dispatch({ type: "switchOrderType", orderType: type });
                  }}
                >
                  {label[type]}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem
                data-testid={PERPS_ORDER_TYPE_TEST_ID.learnMore}
                onSelect={() => {
                  setIsAboutOpen(true);
                }}
              >
                <Trans>Learn More</Trans>
              </DropdownMenuItem>
            </FlatDropdownMenuContent>
          </DropdownMenu>
          <OrderTypeHelpTip orderType={tab} title={label[tab]} />
        </FlatTabsList>
      </Tabs>
      <AboutOrderTypesDialog
        open={isAboutOpen}
        onOpenChange={setIsAboutOpen}
        orderTypes={ABOUT_DIALOG_ORDER_TYPES.map((type) => ({ type, label: label[type] }))}
        currentType={tab}
      />
    </>
  );
}
