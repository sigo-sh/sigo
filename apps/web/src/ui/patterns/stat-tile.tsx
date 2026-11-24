import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "../lib/utils.ts";

/**
 * 统计格一行：等宽一行、1px `--border` 缝、外圈 `container` 圆角。
 * 语义是一个 `<dl>`，每个 StatTile 是一组 `<dt>` / `<dd>`。
 */
function StatTileGroup({ className, ...props }: React.ComponentProps<"dl">) {
  return (
    <dl
      data-slot="stat-tile-group"
      className={cn(
        "grid auto-cols-fr grid-flow-col gap-px overflow-hidden rounded-container border border-border bg-border",
        className,
      )}
      {...props}
    />
  );
}

const statValueVariants = cva("font-mono font-semibold text-foreground", {
  variants: {
    size: {
      default: "text-display-sm",
      // 单屏唯一主数
      primary: "text-display-lg",
    },
  },
  defaultVariants: { size: "default" },
});

// Herdbeat 没有交易涨跌语义；tone 只表达通用状态色，具体含义由调用方决定。
const statChangeVariants = cva("font-mono text-label", {
  variants: {
    tone: {
      muted: "text-muted-foreground",
      success: "text-success",
      destructive: "text-destructive",
    },
  },
  defaultVariants: { tone: "muted" },
});

interface StatTileProps
  extends
    Omit<React.ComponentProps<"div">, "children">,
    VariantProps<typeof statValueVariants>,
    VariantProps<typeof statChangeVariants> {
  /** 标签（`label` muted） */
  label: React.ReactNode;
  /** 大数：调用方已格式化好的字符串 / 节点 */
  value: React.ReactNode;
  /** 副值：变化量或补充说明 */
  change?: React.ReactNode;
}

/** 统计格：标签 + 大数 + 副值。`tone` 由调用方按领域符号决定，组件不判正负。 */
function StatTile({ label, value, change, size, tone, className, ...props }: StatTileProps) {
  return (
    <div
      data-slot="stat-tile"
      className={cn("flex min-w-0 flex-col gap-1 bg-card p-panel-p", className)}
      {...props}
    >
      <dt className="truncate text-label text-muted-foreground">{label}</dt>
      <dd className={cn(statValueVariants({ size }), "truncate")}>{value}</dd>
      {change !== undefined && (
        <dd className={cn(statChangeVariants({ tone }), "truncate")}>{change}</dd>
      )}
    </div>
  );
}

export { StatTile, StatTileGroup };
export type { StatTileProps };
