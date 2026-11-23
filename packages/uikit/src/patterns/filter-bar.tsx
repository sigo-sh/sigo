import type * as React from "react";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

interface FilterBarProps extends Omit<React.ComponentProps<"div">, "onChange"> {
  /** 当前筛选值（恒有一个选中，再点已选中项不会清空） */
  value: string;
  onValueChange: (value: string) => void;
  /** 筛选组的无障碍名（「Market filter」） */
  "aria-label": string;
  /** 右侧插槽：搜索框、视图切换 */
  end?: React.ReactNode;
}

/**
 * pill 形单选筛选条（ADR-0223 决策 6）：选中 = `--fill`、悬停 = `--fill-3`，右侧可挂搜索 / 视图切换。
 * 放在 PageHeader 的 `toolbar` 里或页面内容顶部。
 */
function FilterBar({
  value,
  onValueChange,
  "aria-label": ariaLabel,
  end,
  className,
  children,
  ...props
}: FilterBarProps) {
  return (
    <div
      data-slot="filter-bar"
      className={cn("flex min-w-0 items-center gap-2", className)}
      {...props}
    >
      <ToggleGroupPrimitive.Root
        type="single"
        role="radiogroup"
        aria-label={ariaLabel}
        value={value}
        // radix 单选再点已选中项会回调 ""：筛选条恒有一个选中，丢弃这次回调
        onValueChange={(next) => {
          if (next) onValueChange(next);
        }}
        className="flex min-w-0 items-center gap-1 overflow-x-auto"
      >
        {children}
      </ToggleGroupPrimitive.Root>
      {end && (
        <div data-slot="filter-bar-end" className="ml-auto flex shrink-0 items-center gap-2">
          {end}
        </div>
      )}
    </div>
  );
}

function FilterBarItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="filter-bar-item"
      className={cn(
        "text-body text-muted-foreground inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-full px-2.5 whitespace-nowrap transition-colors outline-none",
        "hover:bg-fill-3 hover:text-foreground focus-visible:ring-ring/50 focus-visible:ring-3",
        "data-[state=on]:bg-fill data-[state=on]:hover:bg-fill data-[state=on]:text-foreground data-[state=on]:font-medium",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { FilterBar, FilterBarItem };
export type { FilterBarProps };
