/** Funding Comparison 分页投影（SIGLA-1368，与 leaderboard 同一套通用分页代数）。 */
export const FUNDING_COMPARISON_PAGE_SIZES = [5, 10, 25, 50] as const;

export type FundingComparisonPageSize = (typeof FUNDING_COMPARISON_PAGE_SIZES)[number];

/** 官方页缺省分页（SIGLA-1368 审计原文，不持久化）。 */
export const DEFAULT_FUNDING_COMPARISON_PAGE_SIZE: FundingComparisonPageSize = 25;

export function isFundingComparisonPageSize(value: number): value is FundingComparisonPageSize {
  return FUNDING_COMPARISON_PAGE_SIZES.some((pageSize) => pageSize === value);
}

export interface FundingComparisonPagination<T> {
  readonly items: readonly T[];
  readonly pageIndex: number;
  readonly pageSize: FundingComparisonPageSize;
  readonly pageCount: number;
  readonly total: number;
  readonly from: number;
  readonly to: number;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
}

export function projectFundingComparisonPagination<T>(
  items: readonly T[],
  pageIndex: number,
  pageSize: FundingComparisonPageSize,
): FundingComparisonPagination<T> {
  const total = items.length;
  const pageCount = total === 0 ? 1 : 1 + Math.trunc((total - 1) / pageSize);
  const clampedPageIndex = Math.min(Math.max(0, Math.trunc(pageIndex)), pageCount - 1);
  const start = clampedPageIndex * pageSize;

  return {
    items: items.slice(start, start + pageSize),
    pageIndex: clampedPageIndex,
    pageSize,
    pageCount,
    total,
    from: start + 1,
    to: Math.min(start + pageSize, total),
    canPrevious: clampedPageIndex > 0,
    canNext: clampedPageIndex < pageCount - 1,
  };
}
