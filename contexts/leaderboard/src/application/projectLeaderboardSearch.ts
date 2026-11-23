import type { LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardWindow } from "../domain/LeaderboardWindow";
import {
  projectLeaderboardOrdering,
  type LeaderboardOrdering,
  type RankedLeaderboardRow,
} from "./projectLeaderboardOrdering";

export function projectLeaderboardSearch(
  rows: readonly LeaderboardRow[],
  query: string,
  window: LeaderboardWindow,
  ordering: LeaderboardOrdering,
): readonly RankedLeaderboardRow[] {
  const ranked = projectLeaderboardOrdering(rows, window, ordering);
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery === "") return ranked;
  return ranked.filter(({ row }) => row.matchesSearch(normalizedQuery));
}
