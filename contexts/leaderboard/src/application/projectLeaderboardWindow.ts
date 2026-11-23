import type { LeaderboardPerformance, LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardWindow } from "../domain/LeaderboardWindow";
import type { RankedLeaderboardRow } from "./projectLeaderboardOrdering";

export interface WindowedLeaderboardRow {
  readonly rank: number;
  readonly row: LeaderboardRow;
  readonly performance: LeaderboardPerformance;
}

export function projectLeaderboardWindow(
  rows: readonly RankedLeaderboardRow[],
  window: LeaderboardWindow,
): readonly WindowedLeaderboardRow[] {
  return rows.map(({ rank, row }) => ({
    rank,
    row,
    performance: row.performances[window],
  }));
}
