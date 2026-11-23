import { afterEach, describe, expect, it } from "vitest";

import { numberFormatConfig } from "@sigla/shared-kernel";

import {
  formatPortfolioAxisValue,
  formatPortfolioChartTimestamp,
  getPortfolioAxisWidth,
} from "./chartFormat";

describe("formatPortfolioAxisValue", () => {
  afterEach(() => {
    numberFormatConfig.set("1,234.56");
  });

  it.each([
    [0, "0"],
    [950, "950"],
    [-1200, "-1,200"],
    [1_234_567, "1,234,567"],
    [12_345_678_901, "12,345,678,901"],
  ])("把 %s 格式化为完整整数 %s（不缩写）", (value, expected) => {
    expect(formatPortfolioAxisValue(value)).toBe(expected);
  });

  it("跟随 Number Formatting 偏好（1.234,56）", () => {
    numberFormatConfig.set("1.234,56");
    expect(formatPortfolioAxisValue(12000)).toBe("12.000");
  });
});

describe("getPortfolioAxisWidth", () => {
  it("空序列回退到最小宽度", () => {
    expect(getPortfolioAxisWidth([])).toBe(52);
  });

  it("按最长刻度字符数放宽列宽", () => {
    const narrow = getPortfolioAxisWidth([100, 200]);
    const wide = getPortfolioAxisWidth([-12000, 120000]);
    expect(wide).toBeGreaterThan(narrow);
  });
});

describe("formatPortfolioChartTimestamp", () => {
  const timestamp = Date.UTC(2026, 7, 18, 6, 30);

  it.each(["en-US", "zh-CN"] as const)(
    "24h 窗（day）只显示时刻，不含日期（locale=%s）",
    (locale) => {
      const formatted = formatPortfolioChartTimestamp(timestamp, locale, "day");

      expect(formatted).not.toContain("2026");
      expect(formatted).not.toContain("Aug");
      expect(formatted).toContain("30");
    },
  );

  it.each(["en-US", "zh-CN"] as const)("7D 窗（week）同时显示日期和时刻（locale=%s）", (locale) => {
    const formatted = formatPortfolioChartTimestamp(timestamp, locale, "week");

    expect(formatted).toContain("2026");
    expect(formatted).toContain("30");
  });

  it.each(["en-US", "zh-CN"] as const)(
    "30D 窗（month）只显示日期，不含时刻（locale=%s）",
    (locale) => {
      const formatted = formatPortfolioChartTimestamp(timestamp, locale, "month");

      expect(formatted).toContain("2026");
      expect(formatted).not.toContain("30");
    },
  );

  it.each(["en-US", "zh-CN"] as const)(
    "All-time 窗（allTime）只显示日期，不含时刻（locale=%s）",
    (locale) => {
      const formatted = formatPortfolioChartTimestamp(timestamp, locale, "allTime");

      expect(formatted).toContain("2026");
      expect(formatted).not.toContain("30");
    },
  );
});
