export const LEADERBOARD_PAGE_SIZES = [5, 10, 25, 50] as const;

export type LeaderboardPageSize = (typeof LEADERBOARD_PAGE_SIZES)[number];

export const DEFAULT_LEADERBOARD_PAGE_SIZE: LeaderboardPageSize = 10;

export function isLeaderboardPageSize(value: number): value is LeaderboardPageSize {
  return LEADERBOARD_PAGE_SIZES.some((pageSize) => pageSize === value);
}

export interface LeaderboardPagination<T> {
  readonly items: readonly T[];
  readonly pageIndex: number;
  readonly pageSize: LeaderboardPageSize;
  readonly pageCount: number;
  readonly total: number;
  readonly from: number;
  readonly to: number;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
}

export function projectLeaderboardPagination<T>(
  items: readonly T[],
  pageIndex: number,
  pageSize: LeaderboardPageSize,
): LeaderboardPagination<T> {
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
