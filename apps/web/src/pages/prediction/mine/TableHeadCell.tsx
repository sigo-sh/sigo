/**
 * TableHeadCell — 持仓表 / History 表共用的列头单元。
 *
 * 两张表的列头样式必须一致（同一个页面里的两张表），抽成一处而非各写各的——
 * 手抄的那份迟早与另一份漂移。
 */
import type { ReactElement, ReactNode } from "react";

import { cn } from "@sigla/uikit";

export function TableHeadCell({
  children,
  align = "left",
}: {
  readonly children: ReactNode;
  readonly align?: "left" | "right";
}): ReactElement {
  return (
    <span
      className={cn(
        "text-muted-foreground text-caption font-semibold tracking-[0.04em] whitespace-nowrap uppercase",
        align === "right" && "text-right",
      )}
    >
      {children}
    </span>
  );
}
