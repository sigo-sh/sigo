import {
  DEFAULT_LEADERBOARD_WINDOW,
  LEADERBOARD_WINDOW_OPTIONS,
  type LeaderboardWindow,
} from "../domain/LeaderboardWindow";

export const LEADERBOARD_WINDOW_STORAGE_KEY = "sigla.leaderboard.window.v1";

export function parseLeaderboardWindowPreference(raw: string | null): LeaderboardWindow {
  return (
    LEADERBOARD_WINDOW_OPTIONS.find(({ value }) => value === raw)?.value ??
    DEFAULT_LEADERBOARD_WINDOW
  );
}
