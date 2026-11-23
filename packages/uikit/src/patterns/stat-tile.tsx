import type * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@sigla/uikit/lib/utils";

/**
 * 统计格一行（Dashboard 模板）：等宽一行、1px `--border` 缝、外圈 `container` 圆角。
 * 语义是一个 `<dl>`，每个 StatTile 是一组 `<dt>` / `<dd>`。
 */
function StatTileGroup({ className, ...props }: React.ComponentProps<"dl">) {
  return (
    <dl
      data-slot="stat-tile-group"
      className={cn(
        "bg-border border-border rounded-container grid auto-cols-fr grid-flow-col gap-px overflow-hidden border",
        className,
      )}
      {...props}
    />
  );
}

const statValueVariants = cva("text-foreground font-mono font-semibold", {
  variants: {
    size: {
      default: "text-display-sm",
      // 单屏唯一主数（账户价值），ADR-0223 决策 1
      primary: "text-display-lg",
    },
  },
  defaultVariants: { size: "default" },
});

const statChangeVariants = cva("text-label font-mono", {
  variants: {
    tone: {
      muted: "text-muted-foreground",
      long: "text-long",
      short: "text-short",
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
  /** 副值：涨跌或补充说明 */
  change?: React.ReactNode;
}

/**
 * 统计格（ADR-0223 决策 6）：标签 + 大数 + 涨跌副值。`tone` 由调用方按领域符号决定，组件不判正负。
 */
function StatTile({ label, value, change, size, tone, className, ...props }: StatTileProps) {
  return (
    <div
      data-slot="stat-tile"
      className={cn("bg-card p-panel-p flex min-w-0 flex-col gap-1", className)}
      {...props}
    >
      <dt className="text-label text-muted-foreground truncate">{label}</dt>
      <dd className={cn(statValueVariants({ size }), "truncate")}>{value}</dd>
      {change !== undefined && (
        <dd className={cn(statChangeVariants({ tone }), "truncate")}>{change}</dd>
      )}
    </div>
  );
}

export { StatTile, StatTileGroup };
export type { StatTileProps };
