import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { useHourlyFundingCountdown } from "./useHourlyFundingCountdown";

describe("useHourlyFundingCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:59:59.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("advances across the UTC hour and shares one clock", () => {
    const first = renderHook(() => useHourlyFundingCountdown(ACTIVE_MARKET_DATA_DEMAND));
    const second = renderHook(() => useHourlyFundingCountdown(ACTIVE_MARKET_DATA_DEMAND));
    expect(first.result.current.countdown).toBe(1);
    expect(first.result.current.countdownStr).toBe(" / 00:00:01");
    expect(second.result.current.countdown).toBe(1);
    act(() => vi.advanceTimersByTime(1000));
    expect(first.result.current.countdown).toBe(0);
    expect(first.result.current.countdownStr).toBe(" / 00:00:00");
    expect(second.result.current.countdown).toBe(0);
    act(() => vi.advanceTimersByTime(1000));
    expect(first.result.current.countdown).toBe(3599);
    expect(first.result.current.countdownStr).toBe(" / 00:59:59");
    first.unmount();
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("整点前最后半秒保留零倒计时，下一 tick 滚到下一小时", () => {
    vi.setSystemTime(new Date("2026-01-01T00:59:59.500Z"));
    const { result, unmount } = renderHook(() =>
      useHourlyFundingCountdown(ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current).toEqual({ countdown: 0, countdownStr: " / 00:00:00" });
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toEqual({ countdown: 3599, countdownStr: " / 00:59:59" });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
