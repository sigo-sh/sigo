import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { NativeSelect, NativeSelectOption } from "@sigla/uikit/ui/native-select";

import { STAKING_PAGE_SIZES } from "./stakingTableView";

interface StakingTablePaginationProps {
  readonly total: number;
  readonly pageIndex: number;
  readonly pageSize: number;
  readonly onPageIndexChange: (pageIndex: number) => void;
  readonly onPageSizeChange?: ((pageSize: number) => void) | undefined;
}

export function StakingTablePagination({
  total,
  pageIndex,
  pageSize,
  onPageIndexChange,
  onPageSizeChange,
}: StakingTablePaginationProps): React.ReactElement | null {
  const { t } = useLingui();
  if (total === 0) return null;

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = pageIndex * pageSize + 1;
  const to = Math.min(total, (pageIndex + 1) * pageSize);

  return (
    <div className="text-muted-foreground text-label flex flex-wrap items-center justify-end gap-3 px-0.5 pt-2">
      {onPageSizeChange !== undefined && (
        <label className="flex items-center gap-2">
          <Trans>Rows per page:</Trans>
          <NativeSelect
            size="sm"
            value={String(pageSize)}
            aria-label={t`Rows per page`}
            className="bg-card rounded-container text-label h-[30px] min-w-[68px] py-0 shadow-none"
            onChange={(event) => {
              const next = STAKING_PAGE_SIZES.find((size) => String(size) === event.target.value);
              if (next !== undefined) onPageSizeChange(next);
            }}
          >
            {STAKING_PAGE_SIZES.map((size) => (
              <NativeSelectOption key={size} value={String(size)}>
                {size}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      )}
      <span className="font-mono tabular-nums">
        {from}-{to} <Trans>of</Trans> {total}
      </span>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="secondary"
          size="small"
          iconOnly
          className="bg-card hover:bg-card rounded-container size-[30px]"
          disabled={pageIndex === 0}
          aria-label={t`Previous page`}
          onClick={() => onPageIndexChange(pageIndex - 1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="small"
          iconOnly
          className="bg-card hover:bg-card rounded-container size-[30px]"
          disabled={pageIndex >= pageCount - 1}
          aria-label={t`Next page`}
          onClick={() => onPageIndexChange(pageIndex + 1)}
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
