import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import type { AccountActivityOrdering } from "@sigla/portfolio";
import { cn } from "@sigla/uikit/lib/utils";

interface SortableTableHeaderProps {
  readonly children?: ReactNode;
  readonly column: string;
  readonly ordering: AccountActivityOrdering | null;
}

export function SortableTableHeader({
  children,
  column,
  ordering,
}: SortableTableHeaderProps): ReactNode {
  const isActive = ordering?.column === column;
  const Icon = !isActive ? ArrowUpDown : ordering.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    // 点击由外层 <th>（`buildSortableTableHeader`）接管，这里不挂 onClick 以免同一次点击触发两回
    // eslint-disable-next-line no-restricted-syntax -- 表头文字随列名伸缩，点击在外层 th。Button 最小档固定 h-6.5 与内距，会撑高表头；不新造尺寸
    <button
      type="button"
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 text-inherit",
        isActive && "text-foreground",
      )}
      data-testid={`sort-${column}`}
    >
      {children}
      <Icon className="size-3" aria-hidden="true" />
    </button>
  );
}
