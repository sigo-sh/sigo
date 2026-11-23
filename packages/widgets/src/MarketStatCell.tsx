import type { JSX, ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

export interface MarketStatCellProps {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly testid?: string;
  readonly valueClassName?: string;
  readonly tooltip?: string;
}

export function MarketStatCell({
  label,
  value,
  testid,
  valueClassName,
  tooltip,
}: MarketStatCellProps): JSX.Element {
  const cell = (
    <div
      className={cn(
        "flex shrink-0 flex-col items-start justify-center gap-1",
        tooltip && "cursor-help",
      )}
      data-testid={testid}
    >
      {/* 每格都留虚线底边位（无 tooltip 的透明）→ 各格同高，不差那 2px（jojo 稿） */}
      <span
        className={cn(
          "text-muted-foreground text-label border-b border-dashed pb-px leading-none",
          tooltip ? "border-muted-foreground" : "border-transparent",
        )}
      >
        {label}
      </span>
      <span
        className={cn("text-foreground text-label leading-none tabular-nums", valueClassName)}
        data-testid={testid ? `${testid}-value` : undefined}
      >
        {value}
      </span>
    </div>
  );
  if (!tooltip) return cell;
  return (
    <Tooltip
      placement="bottom"
      contentProps={{ sideOffset: 8, className: "max-w-70" }}
      disableHoverableContent
      title={tooltip}
    >
      {cell}
    </Tooltip>
  );
}
