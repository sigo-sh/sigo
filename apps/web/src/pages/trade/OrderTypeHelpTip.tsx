/**
 * `OrderTypeHelpTip` —— 订单类型 tab 行尾的 ⓘ；Chase 点击展开完整说明，其余 hover / focus 看定义。
 * perps / spot 两个下单面共用（皮肤见 `orderTypeTabStrip.ts`）。
 */
import type { JSX } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Info } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@sigla/uikit/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipDescription,
  TooltipTitle,
  TooltipTrigger,
} from "@sigla/uikit/ui/tooltip";

import { ChaseLifecycleDescription } from "@/layout/chase/ChaseLifecycleDescription";

import { ORDER_TYPE_HELP, type OrderTypeHelpKey } from "./orderTypeHelp";

export function OrderTypeHelpTip({
  orderType,
  title,
}: {
  readonly orderType: OrderTypeHelpKey;
  /** 当前类型的展示名（各面自己的 i18n 标签），作 tooltip 标题。 */
  readonly title: string;
}): JSX.Element {
  const { i18n } = useLingui();
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="small"
      iconOnly
      aria-label={i18n._(msg`About this order type`)}
      data-testid="order-type-help"
      className="text-muted-foreground hover:text-foreground ml-auto size-auto cursor-help rounded-none p-0 hover:bg-transparent"
    >
      <Info className="size-3.5" aria-hidden="true" />
    </Button>
  );

  if (orderType === "chase") {
    return (
      <Popover>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent
          variant="panel"
          side="bottom"
          align="end"
          aria-label={title}
          className="flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3"
        >
          <PopoverTitle>{title}</PopoverTitle>
          <PopoverDescription>{i18n._(ORDER_TYPE_HELP.chase)}</PopoverDescription>
          <ChaseLifecycleDescription />
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      {/* ⓘ 在行尾，卡片贴右时箭头（对准 ⓘ 中心）会撞进右上 10px 圆角；arrowPadding = 圆角半径，
          Floating UI 对「触发元素比 padding 还小」的情形会平移卡片本身而不是隐藏箭头 */}
      <TooltipContent side="bottom" align="end" arrowPadding={10}>
        <TooltipTitle>{title}</TooltipTitle>
        <TooltipDescription>{i18n._(ORDER_TYPE_HELP[orderType])}</TooltipDescription>
      </TooltipContent>
    </Tooltip>
  );
}
