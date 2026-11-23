import { createElement, type ReactNode, type ThHTMLAttributes } from "react";

import type { AccountActivityOrdering } from "@sigla/portfolio";

import { SortableTableHeader } from "./panel/SortableTableHeader";

export function sortableTableHeader(
  label: ReactNode,
  column: string,
  ordering: AccountActivityOrdering | null,
  onOrderingChange: (column: string) => void,
): {
  readonly header: ReactNode;
  readonly mobileHeader: ReactNode;
  readonly headerProps: ThHTMLAttributes<HTMLTableCellElement>;
} {
  const isActive = ordering?.column === column;
  return {
    header: createElement(SortableTableHeader, { column, ordering }, label),
    mobileHeader: label,
    headerProps: {
      "aria-sort": isActive ? (ordering.direction === "asc" ? "ascending" : "descending") : "none",
      // 整格可点：内层 button 只做键盘 / 读屏入口，其 click 冒泡到这里统一处理
      className: "cursor-pointer",
      onClick: () => onOrderingChange(column),
    },
  };
}
