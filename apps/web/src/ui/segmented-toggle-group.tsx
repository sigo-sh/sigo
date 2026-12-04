/**
 * Capsule segmented toggle (decision 0055): light capsule well with a white sliding thumb; items are muted by default and use a floating surface thumb + subtle ring when active.
 * - `xs` (default): small inline toggles such as `$` / `%` in watchlist bars, item height 18.
 * - `sm`: single-select toggles on the right of settings rows (DeskAppearance "Comfortable / Compact", "Collapsed / Expanded") and pane header "Terminal / Chat", item height 26.
 */
import { createContext, use, type ComponentProps } from "react";

import { cn } from "./lib/utils.ts";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.tsx";

type SegmentSize = "xs" | "sm";

const SegmentSizeContext = createContext<SegmentSize>("xs");

const WELL = "rounded-capsule bg-fill-regular p-0.5";

// Thumb: flat fill-segment-on (white in light mode, raised gray in dark mode) with no shadow (decision 0059).
const THUMB = "data-[state=on]:bg-fill-segment-on data-[state=on]:text-fg";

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
