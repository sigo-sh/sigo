/**
 * 胶囊分段切换（决策 0055）：浅底胶囊里套一个白色滑块，项常态 muted，选中是浮层面滑块 + 细环。
 * - `xs`（默认）：收藏栏 `$` / `%` 那类行内小切换，项高 18。
 * - `sm`：设置行右侧的单选切换（DeskAppearance「舒适 / 紧凑」「折叠 / 展开」）、窗格标题栏「终端 / 对话」，项高 26。
 */
import { createContext, use, type ComponentProps } from "react";

import { cn } from "./lib/utils.ts";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.tsx";

type SegmentSize = "xs" | "sm";

const SegmentSizeContext = createContext<SegmentSize>("xs");

const WELL = "rounded-capsule bg-fill-regular p-0.5";

// 滑块：web 的 surface-float 即 surface-popover（浅色白、深色抬起一档），细环取 elevation-rest。
const THUMB =
  "data-[state=on]:bg-surface-popover data-[state=on]:text-fg data-[state=on]:shadow-rest";

const ITEM: Record<SegmentSize, string> = {
  xs: cn(
    "h-4.5 min-w-5.5 rounded-capsule px-2 py-0 text-label leading-4 font-normal text-fg-muted",
    THUMB,
    "data-[state=on]:font-medium",
  ),
  sm: cn(
    "h-6.5 rounded-capsule px-3.5 py-0 text-body-sm font-normal text-fg-muted",
    THUMB,
    "data-[state=on]:font-semibold",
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
        className={cn(WELL, className)}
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
