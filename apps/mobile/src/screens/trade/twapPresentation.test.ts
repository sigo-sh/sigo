import { describe, expect, it } from "vitest";

import { formatTwapElapsed, formatTwapRuntime } from "./twapPresentation";

describe("formatTwapRuntime", () => {
  it.each([
    [5, "5m"],
    [90, "1h 30m"],
    [2 * 24 * 60 + 3 * 60 + 4, "2d 3h 4m"],
    [7 * 24 * 60, "7d"],
  ])("把 %i 分钟格式化为规范 D/H/M 组合", (totalMinutes, expected) => {
    expect(formatTwapRuntime(totalMinutes)).toBe(expected);
  });
});

describe("formatTwapElapsed", () => {
  it.each([
    [0, "00:00:00"],
    [129, "00:02:09"],
    [3723, "01:02:03"],
  ])("把 %i 秒格式化为 HH:MM:SS", (seconds, expected) => {
    expect(formatTwapElapsed(seconds)).toBe(expected);
  });
});
