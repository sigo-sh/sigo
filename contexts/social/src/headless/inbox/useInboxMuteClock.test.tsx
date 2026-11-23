// @vitest-environment jsdom
// 静音到期时钟（SIGLA-2143 修 SIGLA-2140 口径）：静音 = mutedUntil > now；到期那一刻自己重算，不等下一帧收件箱。
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DM_MUTE_FOREVER_UNTIL } from "../../domain/value-objects/dmProtocol";
import { nextMuteExpiryMs, useInboxEntryMuted, useInboxMuteClock } from "./useInboxMuteClock";

const NOW = Date.parse("2026-11-09T00:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

describe("nextMuteExpiryMs", () => {
  it("取现在之后最早的到期；已到期 / 未静音不算；永久按定时器上限分段", () => {
    expect(nextMuteExpiryMs([null, iso(NOW - 1), iso(NOW + 5_000), iso(NOW + 1_000)], NOW)).toBe(
      NOW + 1_000,
    );
    expect(nextMuteExpiryMs([null, iso(NOW - 1)], NOW)).toBeNull();
    expect(nextMuteExpiryMs([DM_MUTE_FOREVER_UNTIL], NOW)).toBe(NOW + 2_147_483_647);
  });
});

describe("useInboxEntryMuted / useInboxMuteClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("1 小时静音：到期前静音，到期那一刻自动恢复（行本身没变）", () => {
    const entry = { mutedUntil: iso(NOW + 3_600_000) };
    const { result } = renderHook(() => useInboxEntryMuted(entry));
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(3_599_000));
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(2_000));
    expect(result.current).toBe(false);
  });

  it("永久静音一直成立；未静音恒 false", () => {
    const forever = renderHook(() => useInboxEntryMuted({ mutedUntil: DM_MUTE_FOREVER_UNTIL }));
    const none = renderHook(() => useInboxEntryMuted({ mutedUntil: null }));
    act(() => vi.advanceTimersByTime(30 * 86_400_000));
    expect(forever.result.current).toBe(true);
    expect(none.result.current).toBe(false);
  });

  it("列表时钟在最近一个到期时前进；后静音的行用当时的时钟判", () => {
    let entries = [{ mutedUntil: iso(NOW + 1_000) }, { mutedUntil: iso(NOW + 8 * 3_600_000) }];
    const { result, rerender } = renderHook(() => useInboxMuteClock(entries));
    expect(result.current).toBe(NOW);
    act(() => vi.advanceTimersByTime(1_500));
    expect(result.current).toBeGreaterThanOrEqual(NOW + 1_000);
    const clock = result.current;
    entries = [...entries, { mutedUntil: iso(Date.now() + 60_000) }];
    rerender();
    act(() => vi.advanceTimersByTime(60_500));
    expect(result.current).toBeGreaterThan(clock + 60_000);
  });
});
