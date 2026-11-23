import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  formatOfficialUsd,
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  formatTrimmedPercent,
  valueSignTone,
} from "./signedDisplay";

describe("signed display formatting", () => {
  it.each([
    ["10024765365.65", "$10,024,765,365.65"],
    ["-158909.44", "-$158,909.44"],
    ["0.005", "$0.01"],
  ])("带符号金额 %s 格式化为 %s", (value, expected) => {
    expect(formatSignedOfficialUsd(new BigNumber(value))).toBe(expected);
  });

  it.each([
    ["48.2", "$48.20"],
    ["-48.2", "$48.20"],
  ])("非负金额 %s 格式化为 %s", (value, expected) => {
    expect(formatOfficialUsd(new BigNumber(value))).toBe(expected);
  });

  it.each([
    ["19230.6086", "1,923,060.86%"],
    ["-0.8036", "-80.36%"],
  ])("比率 %s 使用 BigNumber × 100", (value, expected) => {
    expect(formatSignedRatioPercent(new BigNumber(value))).toBe(expected);
  });

  it.each([
    ["10", "10"],
    ["4", "4"],
    ["4.5", "4.5"],
    ["4.50", "4.5"],
    ["0.25", "0.25"],
  ])("百分数 %s → %s", (input, expected) => {
    expect(formatTrimmedPercent(new BigNumber(input))).toBe(expected);
  });
});

describe("valueSignTone", () => {
  it.each([
    ["1.234567890123456789", "up"],
    ["0.00000000000000000001", "up"],
    ["-1.234567890123456789", "down"],
    ["-0.00000000000000000001", "down"],
    ["0", "neutral"],
    ["-0", "neutral"],
  ] as const)("%s 映射为 %s 且不改变金额", (source, tone) => {
    const value = new BigNumber(source);
    const original = value.toString();
    expect(valueSignTone(value)).toBe(tone);
    expect(value.toString()).toBe(original);
  });
});
