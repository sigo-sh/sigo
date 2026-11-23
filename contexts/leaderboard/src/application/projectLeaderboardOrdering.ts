import type BigNumber from "bignumber.js";

import type { LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardWindow } from "../domain/LeaderboardWindow";

export const LEADERBOARD_SORT_KEYS = ["accountValue", "pnl", "roi", "volume"] as const;
export type LeaderboardSortKey = (typeof LEADERBOARD_SORT_KEYS)[number];
export type SortDirection = "asc" | "desc";

export interface LeaderboardOrdering {
  readonly key: LeaderboardSortKey;
  readonly direction: SortDirection;
}

export interface RankedLeaderboardRow {
  readonly rank: number;
  readonly row: LeaderboardRow;
}

export const DEFAULT_LEADERBOARD_ORDERING: LeaderboardOrdering = {
  key: "pnl",
  direction: "desc",
};

interface SortableRow {
  readonly row: LeaderboardRow;
  readonly sourceOrder: number;
  readonly value: BigNumber;
}

interface RankedSortableRow extends SortableRow {
  readonly rank: number;
}

const projectionCache = new WeakMap<
  readonly LeaderboardRow[],
  Map<string, readonly RankedLeaderboardRow[]>
>();

function sortValue(
  row: LeaderboardRow,
  window: LeaderboardWindow,
  key: LeaderboardSortKey,
): BigNumber {
  if (key === "accountValue") return row.accountValue;
  return row.performances[window][key];
}

function compareRows(direction: SortDirection) {
  return (left: SortableRow, right: SortableRow): number => {
    const valueOrder = left.value.comparedTo(right.value) ?? 0;
    if (valueOrder === 0) return left.sourceOrder - right.sourceOrder;
    return direction === "asc" ? valueOrder : -valueOrder;
  };
}

export function projectLeaderboardOrdering(
  rows: readonly LeaderboardRow[],
  window: LeaderboardWindow,
  ordering: LeaderboardOrdering,
): readonly RankedLeaderboardRow[] {
  const cacheKey = `${window}:${ordering.key}:${ordering.direction}`;
  const cached = projectionCache.get(rows)?.get(cacheKey);
  if (cached !== undefined) return cached;

  const sortableRows = rows.map((row, sourceOrder) => ({
    row,
    sourceOrder,
    value: sortValue(row, window, ordering.key),
  }));
  const descendingRows: readonly RankedSortableRow[] = [...sortableRows]
    .sort(compareRows("desc"))
    .map((sortableRow, index) => ({ ...sortableRow, rank: index + 1 }));
  const displayRows =
    ordering.direction === "desc"
      ? descendingRows
      : [...descendingRows].sort(compareRows(ordering.direction));

  const result = displayRows.map(({ rank, row }) => ({ rank, row }));
  const cache = projectionCache.get(rows) ?? new Map<string, readonly RankedLeaderboardRow[]>();
  cache.set(cacheKey, result);
  projectionCache.set(rows, cache);

  return result;
}

export function nextLeaderboardOrdering(
  current: LeaderboardOrdering,
  key: LeaderboardSortKey,
): LeaderboardOrdering {
  if (current.key !== key) return { key, direction: "asc" };
  return { key, direction: current.direction === "asc" ? "desc" : "asc" };
}

/** 交易员页的榜单名次：30D PNL 降序下该地址的全局 Rank 行；不在榜 → undefined。 */
export function findLeaderboardTraderRank(
  rows: readonly LeaderboardRow[],
  address: string,
): RankedLeaderboardRow | undefined {
  return projectLeaderboardOrdering(rows, "month", { key: "pnl", direction: "desc" }).find(
    (item) => item.row.address === address,
  );
}
