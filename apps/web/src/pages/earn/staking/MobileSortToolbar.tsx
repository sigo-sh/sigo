import type { TableSort } from "@sigla/staking";
import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";

import { SortableHeader } from "./SortableHeader";

interface MobileSortToolbarProps<K extends string> {
  readonly keys: readonly K[];
  readonly labels: Record<K, React.ReactNode>;
  readonly sort: TableSort<K>;
  readonly onSortChange: (key: K) => void;
  readonly label: string;
}

export function MobileSortToolbar<K extends string>({
  keys,
  labels,
  sort,
  onSortChange,
  label,
}: MobileSortToolbarProps<K>): React.ReactElement | null {
  const isMobile = useIsMobile();
  if (!isMobile) return null;

  return (
    <div
      role="toolbar"
      aria-label={label}
      className="no-scrollbar flex gap-1 overflow-x-auto px-2 py-1"
    >
      {keys.map((key) => (
        <SortableHeader key={key} sortKey={key} sort={sort} onSortChange={onSortChange}>
          {labels[key]}
        </SortableHeader>
      ))}
    </div>
  );
}
