// 排序偏好的持久化形态：Sigla 自有版本化 key + JSON。缺失、损坏、旧版本或未知取值一律回退
// PNL 降序；读写哪个 storage 由 headless store 决定（壳注入）。
import {
  DEFAULT_LEADERBOARD_ORDERING,
  LEADERBOARD_SORT_KEYS,
  type LeaderboardOrdering,
  type LeaderboardSortKey,
  type SortDirection,
} from "../application/projectLeaderboardOrdering";

export const LEADERBOARD_ORDERING_STORAGE_KEY = "sigla.leaderboard.ordering.v1";
const PREFERENCE_VERSION = 1;

function isSortKey(value: unknown): value is LeaderboardSortKey {
  return LEADERBOARD_SORT_KEYS.includes(value as LeaderboardSortKey);
}

function isDirection(value: unknown): value is SortDirection {
  return value === "asc" || value === "desc";
}

export function parseLeaderboardOrderingPreference(value: string | null): LeaderboardOrdering {
  if (value === null) return DEFAULT_LEADERBOARD_ORDERING;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_LEADERBOARD_ORDERING;
    const preference = parsed as Record<string, unknown>;
    if (
      preference["version"] !== PREFERENCE_VERSION ||
      !isSortKey(preference["key"]) ||
      !isDirection(preference["direction"])
    ) {
      return DEFAULT_LEADERBOARD_ORDERING;
    }
    return { key: preference["key"], direction: preference["direction"] };
  } catch {
    return DEFAULT_LEADERBOARD_ORDERING;
  }
}

export function serializeLeaderboardOrderingPreference(ordering: LeaderboardOrdering): string {
  return JSON.stringify({ version: PREFERENCE_VERSION, ...ordering });
}
