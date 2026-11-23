import type { JSX, ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Tooltip, TooltipProvider } from "@sigla/uikit/ui/tooltip";

/** 下单摘要行左侧虚线 label + hover Tooltip，对齐官方与账户摘要的释义触发器。 */
export function OrderInfoLabel({
  tooltip,
  children,
}: {
  readonly tooltip: ReactNode;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <TooltipProvider delayDuration={0}>
      <Tooltip content={tooltip} delayDuration={0}>
        <FlatButton
          type="button"
          variant="ghost"
          size="small"
          className={cn(
            "text-muted-foreground h-auto cursor-help rounded-none p-0 underline decoration-dashed underline-offset-2 hover:bg-transparent hover:text-inherit",
          )}
        >
          {children}
        </FlatButton>
      </Tooltip>
    </TooltipProvider>
  );
}
