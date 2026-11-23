// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useCountdown } from "./useCountdown";

/**
 * useCountdown 的 null 语义 = UpDownCard 的 LIVE 徽判据源（票 11）：窗口开 → 非 null（徽亮）、
 * 窗口结束 / 无窗口 → null（徽灭）。初值 = 挂载时 `Date.now()`，故这些判定在首帧即定，无需推进定时器。
 */
describe("useCountdown — 窗口开/关的 null 语义（LIVE 徽判据）", () => {
  it("窗口未结束（未来 endDate）→ 非 null 倒计时串", () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const { result } = renderHook(() => useCountdown(future));
    expect(result.current).not.toBeNull();
  });

  it("窗口已结束（过去 endDate）→ null（徽应灭）", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const { result } = renderHook(() => useCountdown(past));
    expect(result.current).toBeNull();
  });

  it("无 endDate → null（无窗口不断言 LIVE）", () => {
    const { result } = renderHook(() => useCountdown(null));
    expect(result.current).toBeNull();
  });

  it("非法 endDate → null", () => {
    const { result } = renderHook(() => useCountdown("not-a-date"));
    expect(result.current).toBeNull();
  });
});
