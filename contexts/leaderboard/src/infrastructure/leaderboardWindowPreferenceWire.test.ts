import { describe, expect, it } from "vitest";

import { parseLeaderboardWindowPreference } from "./leaderboardWindowPreferenceWire";

describe("parseLeaderboardWindowPreference", () => {
  it.each([null, "", "foo", '"week"', " month "])("非法偏好 %s 回退 30D", (raw) => {
    expect(parseLeaderboardWindowPreference(raw)).toBe("month");
  });

  it.each(["day", "week", "month", "allTime"] as const)("恢复合法窗口 %s", (raw) => {
    expect(parseLeaderboardWindowPreference(raw)).toBe(raw);
  });
});
