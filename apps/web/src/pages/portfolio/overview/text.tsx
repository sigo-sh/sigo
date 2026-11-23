// Portfolio 壳内的文字类展示原语（label/value 行、分组标题）。
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { downTextClassName, mutedTextClassName, upTextClassName } from "../styles";

/**
 * 数值位加载骨架（jojo 稿 10-04）：外层占满所在行的行高（1lh），数值到达时不跳行；
 * 骨架条尺寸由调用方按稿给（className 带 h-* / w-*）。
 * 外层顶对齐而非稿的 middle：middle 按基线 + x-height 居中，会把行盒撑高约 1px，多行叠加后卡片可见跳动。
 */
export function ValueSkeleton({ className }: { readonly className: string }) {
  return (
    <span className="inline-flex h-[1lh] items-center align-top">
      <Skeleton className={cn("block", className)} />
    </span>
  );
}

export function Metric({
  label,
  value,
  tone,
  tooltip,
  testId,
  loading = false,
}: {
  readonly label: ReactNode;
  readonly value: string;
  readonly tone?: "up" | "down" | undefined;
  /** 有释义时 label 走点状下划线 + hover 上方浮层（对齐官方 HL portfolio 卡片）。 */
  readonly tooltip?: ReactNode;
  readonly testId?: string;
  /** 数据首屏取数中：数值位换成 64×14 骨架，label 照常。 */
  readonly loading?: boolean;
}) {
  const labelClassName = cn("text-label leading-4 font-medium", mutedTextClassName);
  return (
    <div className="flex items-baseline justify-between gap-3" data-testid={testId}>
      {tooltip === undefined ? (
        <span className={labelClassName}>{label}</span>
      ) : (
        <Tooltip content={tooltip} side="top" delayDuration={0}>
          <FlatButton
            type="button"
            variant="ghost"
            size="small"
            className={cn(
              labelClassName,
              "h-auto cursor-help rounded-none p-0 underline decoration-dashed underline-offset-[2.4px] hover:bg-transparent hover:text-inherit",
            )}
          >
            {label}
          </FlatButton>
        </Tooltip>
      )}
      <span
        className={cn(
          "text-body leading-5 font-medium tabular-nums",
          tone === "up" ? upTextClassName : tone === "down" ? downTextClassName : "text-foreground",
        )}
      >
        {loading ? <ValueSkeleton className="h-3.5 w-16" /> : value}
      </span>
    </div>
  );
}

export function GroupLabel({ children }: { readonly children: ReactNode }) {
  return <span className="text-foreground text-label leading-4 font-medium">{children}</span>;
}
