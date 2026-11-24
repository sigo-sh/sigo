/**
 * 凹井分段切换（收藏栏 `$` / `%` 那类）：根是凹井，项常态 muted，选中抬到 fill 面 + 前景色。
 */
import type { ComponentProps } from "react";

import { cn } from "./lib/utils.ts";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.tsx";

export function SegmentedToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroup>) {
  return (
    <ToggleGroup
      variant="text"
      size="sm"
      spacing={0.5}
      className={cn("rounded-control bg-fill-2 p-0.5", className)}
      {...props}
    />
  );
}

export function SegmentedToggleGroupItem({
  className,
  ...props
}: ComponentProps<typeof ToggleGroupItem>) {
  return (
    <ToggleGroupItem
      className={cn(
        "h-4.5 min-w-5.5 rounded-control px-1.5 py-0 text-label leading-4 font-normal",
        "data-[state=on]:bg-fill data-[state=on]:font-normal data-[state=on]:text-foreground data-[state=on]:shadow-xs",
        className,
      )}
      {...props}
    />
  );
}
