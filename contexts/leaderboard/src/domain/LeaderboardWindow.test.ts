import { describe, expect, it } from "vitest";

import { LEADERBOARD_WINDOW_OPTIONS, parseLeaderboardWindow } from "./LeaderboardWindow";

describe("LeaderboardWindow", () => {
  it("按官方文案唯一映射 day/week/month/allTime", () => {
    expect(LEADERBOARD_WINDOW_OPTIONS).toEqual([
      { label: "24h", value: "day" },
      { label: "7D", value: "week" },
      { label: "30D", value: "month" },
      { label: "All-time", value: "allTime" },
    ]);
  });

  it("未知值抛错，不静默回退到其他窗口", () => {
    expect(() => parseLeaderboardWindow("year")).toThrow("Unknown leaderboard window: year");
  });
});
