import type * as React from "react";
import { Slot } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

/**
 * 列表行的容器：描边 + `container` 圆角、内边距 4，行圆角同心 10 − 4 = 6（`control`）。
 * 侧栏导航、设备、Bot 列表这类「行即入口」的列表用它；行之间不画分隔线。
 */
function ListRowGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="list-row-group"
      className={cn("border-border rounded-container flex flex-col gap-0.5 border p-1", className)}
      {...props}
    />
  );
}

interface ListRowProps extends Omit<React.ComponentProps<"div">, "title"> {
  /** 左侧图标 / 头像（建议 16 图标或 28 头像） */
  leading?: React.ReactNode;
  /** 主文字（`body` 500） */
  title: React.ReactNode;
  /** 次文字（`label` muted） */
  description?: React.ReactNode;
  /** 右侧 meta / chip */
  trailing?: React.ReactNode;
  /** 选中：`--fill` 底 + `aria-current` */
  selected?: boolean;
  /**
   * 把行样式落到唯一子元素上（`<a>` / `<Link>` / `<button>`），整行可点。
   * 此时 children 只放那个空元素，内容一律走 props。
   */
  asChild?: boolean;
}

/** 列表行（ADR-0223 决策 6）：最小高 `--row-comfy`；可点行悬停 `--fill-3`，选中 `--fill` */
function ListRow({
  leading,
  title,
  description,
  trailing,
  selected = false,
  asChild = false,
  className,
  children,
  ...props
}: ListRowProps) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      data-slot="list-row"
      data-selected={selected || undefined}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "text-foreground min-h-row-comfy rounded-control flex items-center gap-3 px-2.5 py-1.5 no-underline transition-colors outline-none",
        "[a&]:hover:bg-fill-3 [button&]:hover:bg-fill-3 focus-visible:ring-ring/50 focus-visible:ring-3",
        "data-[selected]:bg-fill data-[selected]:hover:bg-fill",
        className,
      )}
      {...props}
    >
      {asChild && <Slot.Slottable>{children}</Slot.Slottable>}
      {leading && (
        <span data-slot="list-row-leading" className="flex shrink-0 items-center">
          {leading}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body truncate font-medium">{title}</span>
        {description && (
          <span className="text-label text-muted-foreground truncate">{description}</span>
        )}
      </span>
      {trailing && (
        <span
          data-slot="list-row-trailing"
          className="text-label text-muted-foreground flex shrink-0 items-center gap-2 font-mono"
        >
          {trailing}
        </span>
      )}
      {!asChild && children}
    </Comp>
  );
}

export { ListRow, ListRowGroup };
export type { ListRowProps };
