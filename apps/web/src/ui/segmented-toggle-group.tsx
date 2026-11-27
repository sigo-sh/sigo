/**
 * 凹井分段切换：根是凹井，项常态 muted，选中抬起 + 前景色。
 * - `xs`（默认）：收藏栏 `$` / `%` 那类行内小切换，选中抬到 fill 面。
 * - `sm`：设置行右侧的单选切换（DeskAppearance「舒适 / 紧凑」「折叠 / 展开」），
 *   井用 modal 面、项高 26、选中抬到 card 面。
 */
import { createContext, use, type ComponentProps } from "react";

import { cn } from "./lib/utils.ts";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.tsx";

type SegmentSize = "xs" | "sm";

const SegmentSizeContext = createContext<SegmentSize>("xs");

const WELL: Record<SegmentSize, string> = {
  xs: "rounded-control bg-fill-regular p-0.5",
  sm: "rounded-overlay-item bg-surface-modal p-0.5",
};

const ITEM: Record<SegmentSize, string> = {
  xs: cn(
    "h-4.5 min-w-5.5 rounded-control px-1.5 py-0 text-label leading-4 font-normal",
    "data-[state=on]:bg-fill-strong data-[state=on]:font-normal data-[state=on]:text-fg data-[state=on]:shadow-xs",
  ),
  sm: cn(
    "h-6.5 rounded-mark px-3 py-0 text-body-sm font-normal text-fg-muted",
    "data-[state=on]:bg-surface-card data-[state=on]:font-medium data-[state=on]:text-fg data-[state=on]:shadow-xs",
  ),
};

export function SegmentedToggleGroup({
  className,
  segmentSize = "xs",
  ...props
}: ComponentProps<typeof ToggleGroup> & { segmentSize?: SegmentSize }) {
  return (
    <SegmentSizeContext value={segmentSize}>
      <ToggleGroup
        variant="text"
        size="sm"
        spacing={0.5}
        className={cn(WELL[segmentSize], className)}
        {...props}
      />
    </SegmentSizeContext>
  );
}

export function SegmentedToggleGroupItem({
  className,
  ...props
}: ComponentProps<typeof ToggleGroupItem>) {
  const size = use(SegmentSizeContext);
  return <ToggleGroupItem className={cn(ITEM[size], className)} {...props} />;
}
