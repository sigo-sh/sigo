import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { NativeSelect, NativeSelectOption } from "@sigla/uikit/ui/native-select";
import type { VaultPagination } from "@sigla/vaults";
import { VAULT_DISCOVERY_OPTIONS } from "@sigla/vaults/shell";

interface VaultsPaginationProps {
  readonly page: VaultPagination<unknown>;
  readonly pageSize: number;
  readonly onPageSizeChange: (pageSize: number) => void;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}

export function VaultsPagination({
  page,
  pageSize,
  onPageSizeChange,
  onPrevious,
  onNext,
}: VaultsPaginationProps): React.ReactElement | null {
  const { t } = useLingui();
  const { pageSizes } = VAULT_DISCOVERY_OPTIONS;
  if (page.total === 0) return null;

  return (
    <div className="text-muted-foreground text-label flex flex-wrap items-center justify-end gap-3 px-0.5">
      <label className="flex items-center gap-2">
        <Trans>Rows per page:</Trans>
        <NativeSelect
          size="sm"
          value={String(pageSize)}
          data-testid="vault-page-size"
          aria-label={t`Rows per page`}
          className="bg-card rounded-container text-label h-[30px] min-w-[68px] py-0 shadow-none"
          onChange={(event) => {
            const nextPageSize = pageSizes.find((size) => String(size) === event.target.value);
            if (nextPageSize !== undefined) onPageSizeChange(nextPageSize);
          }}
        >
          {pageSizes.map((size) => (
            <NativeSelectOption key={size} value={String(size)}>
              {size}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      <span className="font-mono tabular-nums">
        {page.from}-{page.to} <Trans>of</Trans> {page.total}
      </span>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="secondary"
          size="small"
          iconOnly
          className="bg-card hover:bg-card rounded-container size-[30px]"
          disabled={page.pageIndex === 0}
          aria-label={t`Previous page`}
          onClick={onPrevious}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="small"
          iconOnly
          className="bg-card hover:bg-card rounded-container size-[30px]"
          disabled={page.pageIndex >= page.pageCount - 1}
          aria-label={t`Next page`}
          onClick={onNext}
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
