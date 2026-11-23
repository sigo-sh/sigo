// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES,
  PORTFOLIO_OVERVIEW_PREFERENCES_KEY,
} from "@sigla/portfolio/testing";

import { usePortfolioOverviewPreferences } from "./usePortfolioOverviewPreferences";

describe("usePortfolioOverviewPreferences", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("首次使用时提供默认偏好", () => {
    const { result } = renderHook(() => usePortfolioOverviewPreferences());

    expect(result.current.preferences).toEqual(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES);
  });

  it("更新后重新挂载仍恢复——scope 与两个时间窗各存各的", () => {
    const first = renderHook(() => usePortfolioOverviewPreferences());

    act(() => {
      first.result.current.update({ performanceScope: "perps", performanceRange: "week" });
      first.result.current.update({ chartRange: "day" });
    });
    first.unmount();

    const second = renderHook(() => usePortfolioOverviewPreferences());
    expect(second.result.current.preferences).toEqual({
      version: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.version,
      performanceScope: "perps",
      performanceRange: "week",
      chartRange: "day",
    });
  });

  it("逐字段修复未知枚举，同时保留其余合法字段", () => {
    localStorage.setItem(
      PORTFOLIO_OVERVIEW_PREFERENCES_KEY,
      JSON.stringify({
        version: 1,
        performanceScope: "vaults-only",
        performanceRange: "week",
        chartRange: "decade",
      }),
    );

    const { result } = renderHook(() => usePortfolioOverviewPreferences());

    expect(result.current.preferences).toEqual({
      version: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.version,
      performanceScope: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.performanceScope,
      performanceRange: "week",
      chartRange: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES.chartRange,
    });
    expect(JSON.parse(localStorage.getItem(PORTFOLIO_OVERVIEW_PREFERENCES_KEY) ?? "null")).toEqual(
      result.current.preferences,
    );
  });

  it("不可解析或版本未知时安全回退并修复存储", () => {
    localStorage.setItem(PORTFOLIO_OVERVIEW_PREFERENCES_KEY, "not-json");
    const malformed = renderHook(() => usePortfolioOverviewPreferences());
    expect(malformed.result.current.preferences).toEqual(DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES);
    malformed.unmount();

    localStorage.setItem(PORTFOLIO_OVERVIEW_PREFERENCES_KEY, JSON.stringify({ version: 99 }));
    const unknownVersion = renderHook(() => usePortfolioOverviewPreferences());
    expect(unknownVersion.result.current.preferences).toEqual(
      DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES,
    );
  });

  it("localStorage 不可用时仍保留会话内更新", () => {
    vi.spyOn(globalThis.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    const { result } = renderHook(() => usePortfolioOverviewPreferences());

    act(() => result.current.update({ performanceScope: "perps" }));

    expect(result.current.preferences.performanceScope).toBe("perps");
  });
});
