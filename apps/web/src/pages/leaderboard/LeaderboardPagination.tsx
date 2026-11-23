import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft, ChevronRight } from "lucide-react";

import type {
  LeaderboardPageSize,
  LeaderboardPagination as LeaderboardPaginationProjection,
} from "@sigla/leaderboard";
import { isLeaderboardPageSize, LEADERBOARD_PAGE_SIZES } from "@sigla/leaderboard/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

interface LeaderboardPaginationProps {
  readonly page: LeaderboardPaginationProjection<unknown>;
  readonly onPageSizeChange: (pageSize: LeaderboardPageSize) => void;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}

export function LeaderboardPagination({
  page,
  onPageSizeChange,
  onPrevious,
  onNext,
}: LeaderboardPaginationProps) {
  const { t } = useLingui();

  return (
    <nav
      aria-label={t`Leaderboard`}
      className="text-muted-foreground text-label flex min-w-0 flex-wrap items-center justify-end gap-x-6 gap-y-2 px-0.5"
    >
      <div className="flex items-center gap-2">
        <span>
          <Trans>Rows per page:</Trans>
        </span>
        <Select
          value={String(page.pageSize)}
          onValueChange={(value) => {
            const nextPageSize = Number(value);
            if (isLeaderboardPageSize(nextPageSize)) onPageSizeChange(nextPageSize);
          }}
        >
          <SelectTrigger size="sm" variant="filled" className="w-16" aria-label={t`Rows per page:`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {LEADERBOARD_PAGE_SIZES.map((pageSize) => (
                <SelectItem key={pageSize} value={String(pageSize)}>
                  {pageSize}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <span className="font-mono tabular-nums">
        {page.from}-{page.to} <Trans>of</Trans> {page.total}
      </span>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          leftIcon={<ChevronLeft aria-hidden="true" />}
          disabled={!page.canPrevious}
          aria-label={t`Previous page`}
          onClick={onPrevious}
        />
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          rightIcon={<ChevronRight aria-hidden="true" />}
          disabled={!page.canNext}
          aria-label={t`Next page`}
          onClick={onNext}
        />
      </div>
    </nav>
  );
}
