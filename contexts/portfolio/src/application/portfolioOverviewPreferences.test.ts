import { describe, expect, it } from "vitest";

import {
  DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES,
  parsePortfolioOverviewPreferences,
  PORTFOLIO_OVERVIEW_PREFERENCES_VERSION,
  readPortfolioOverviewPreferences,
  serializePortfolioOverviewPreferences,
  updatePortfolioOverviewPreferences,
} from "./portfolioOverviewPreferences";

function stored(value: unknown): string {
  return JSON.stringify(value);
}

describe("Portfolio 总览偏好的版本与校验", () => {
  it("空 storage 用默认值且无需修复", () => {
    expect(readPortfolioOverviewPreferences(null)).toEqual({
      preferences: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES,
      shouldRepairStorage: false,
    });
  });

  it("非法 JSON 回落默认值并要求修复 storage", () => {
    const result = readPortfolioOverviewPreferences("{not json");

    expect(result.preferences).toEqual(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES);
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("未知版本整份回落默认值，不做半份合并", () => {
    const result = readPortfolioOverviewPreferences(
      stored({ version: 99, performanceScope: "perps", performanceRange: "week" }),
    );

    expect(result.preferences).toEqual(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES);
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("合法 payload 原样保留，且与原串一致无需修复", () => {
    const preferences = {
      version: 1 as const,
      performanceScope: "perps" as const,
      performanceRange: "week" as const,
      chartRange: "day" as const,
    };
    const result = readPortfolioOverviewPreferences(
      serializePortfolioOverviewPreferences(preferences),
    );

    expect(result).toEqual({ preferences, shouldRepairStorage: false });
  });

  it("未知 scope / 时间窗各自回落默认值，其余字段保留", () => {
    const parsed = parsePortfolioOverviewPreferences({
      version: PORTFOLIO_OVERVIEW_PREFERENCES_VERSION,
      performanceScope: "vaults-only",
      performanceRange: "week",
      chartRange: "decade",
    });

    expect(parsed).toEqual({
      version: PORTFOLIO_OVERVIEW_PREFERENCES_VERSION,
      performanceScope: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.performanceScope,
      performanceRange: "week",
      chartRange: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.chartRange,
    });
  });

  it("序列化往返保持不变", () => {
    const preferences = {
      version: 1 as const,
      performanceScope: "perps" as const,
      performanceRange: "allTime" as const,
      chartRange: "allTime" as const,
    };

    expect(
      parsePortfolioOverviewPreferences(
        JSON.parse(serializePortfolioOverviewPreferences(preferences)),
      ),
    ).toEqual(preferences);
  });
});

describe("updatePortfolioOverviewPreferences", () => {
  it("单字段补丁合并，不动其余字段", () => {
    const updated = updatePortfolioOverviewPreferences(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES, {
      chartRange: "day",
    });

    expect(updated).toEqual({ ...DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES, chartRange: "day" });
  });

  it("统计卡 scope 与时间窗各存各的，互不覆盖", () => {
    const updated = updatePortfolioOverviewPreferences(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES, {
      performanceScope: "perps",
      performanceRange: "week",
    });

    expect(updated).toEqual({
      ...DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES,
      performanceScope: "perps",
      performanceRange: "week",
    });
    expect(updated.chartRange).toBe(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.chartRange);
  });
});
