import { describe, expect, it } from "vitest";

import { formatFundingCountdown } from "./formatFundingCountdown";

describe("formatFundingCountdown", () => {
  it("把剩余秒数格式化为 HH:MM:SS", () => {
    expect(formatFundingCountdown(2723)).toBe("00:45:23");
  });

  it.each([
    [0, "00:00:00"],
    [1, "00:00:01"],
    [3600, "01:00:00"],
  ])("剩余 %i 秒保留有效倒计时 %s", (seconds, expected) => {
    expect(formatFundingCountdown(seconds)).toBe(expected);
  });

  it.each([-1, NaN, Infinity, -Infinity])("非法秒数 %s 返回空串", (seconds) => {
    expect(formatFundingCountdown(seconds)).toBe("");
  });
});
