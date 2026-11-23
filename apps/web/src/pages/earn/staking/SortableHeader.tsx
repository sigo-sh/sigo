import { ChevronDown, ChevronUp } from "lucide-react";

import type { TableSort } from "@sigla/staking";
import { Button } from "@sigla/uikit/ui/button";

interface SortableHeaderProps<K extends string> {
  readonly children: React.ReactNode;
  readonly sortKey: K;
  readonly sort: TableSort<K>;
  readonly onSortChange: (key: K) => void;
}

export function SortableHeader<K extends string>({
  children,
  sortKey,
  sort,
  onSortChange,
}: SortableHeaderProps<K>): React.ReactElement {
  const isActive = sort.key === sortKey;

  return (
    <Button
      type="button"
      variant="ghost"
      size="small"
      className="h-auto py-0"
      rightIcon={
        isActive ? (
          sort.direction === "asc" ? (
            <ChevronUp aria-hidden="true" className="size-3" />
          ) : (
            <ChevronDown aria-hidden="true" className="size-3" />
          )
        ) : undefined
      }
      onClick={() => onSortChange(sortKey)}
    >
      {children}
    </Button>
  );
}
