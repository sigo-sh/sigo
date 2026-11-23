export const LEADERBOARD_WINDOW_OPTIONS = [
  { label: "24h", value: "day" },
  { label: "7D", value: "week" },
  { label: "30D", value: "month" },
  { label: "All-time", value: "allTime" },
] as const;

export type LeaderboardWindow = (typeof LEADERBOARD_WINDOW_OPTIONS)[number]["value"];
export const DEFAULT_LEADERBOARD_WINDOW: LeaderboardWindow = "month";
export type LeaderboardWindowLabel = (typeof LEADERBOARD_WINDOW_OPTIONS)[number]["label"];
export const LEADERBOARD_WINDOWS: readonly LeaderboardWindow[] = LEADERBOARD_WINDOW_OPTIONS.map(
  ({ value }) => value,
);

export function parseLeaderboardWindow(value: string): LeaderboardWindow {
  const option = LEADERBOARD_WINDOW_OPTIONS.find((candidate) => candidate.value === value);
  if (!option) {
    throw new Error(`Unknown leaderboard window: ${value}`);
  }
  return option.value;
}

export function getLeaderboardWindowLabel(window: LeaderboardWindow): LeaderboardWindowLabel {
  const option = LEADERBOARD_WINDOW_OPTIONS.find((candidate) => candidate.value === window);
  if (!option) {
    throw new Error(`Unknown leaderboard window: ${window}`);
  }
  return option.label;
}
