/**
 * 凹井分段切换（jojo 稿收藏栏 `$` / `%`）：根是凹井（input-well 底 + 2px 内距），项 18px 高、
 * 常态 muted、选中抬到 accent 面 + 前景色 + 细阴影，字 12 / 400。
 *
 * 基于 `ui/toggle-group` 组合，不改基础组件本体。`spacing={0.5}` 让项之间留 2px，
 * 同时绕开 toggle-group 在 `spacing=0` 时把相邻项拼成一条的圆角规则。
 */
import type { ComponentProps } from "react";

import { cn } from "@sigla/uikit/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

export function SegmentedToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroup>) {
  return (
    <ToggleGroup
      variant="text"
      size="sm"
      spacing={0.5}
      className={cn("bg-fill-2 rounded-control p-0.5", className)}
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
        "rounded-control text-label h-4.5 min-w-5.5 px-1.5 py-0 leading-4 font-normal",
        "data-[state=on]:bg-fill data-[state=on]:text-foreground data-[state=on]:font-normal data-[state=on]:shadow-xs",
        className,
      )}
      {...props}
    />
  );
}
