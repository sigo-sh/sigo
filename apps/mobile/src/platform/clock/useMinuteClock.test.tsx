// 分钟级墙钟：同一分钟内快照恒定（屏不会每秒重算投影），恢复订阅后第一帧就是当前分钟。
import { act } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMinuteClock } from "./useMinuteClock";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const START = 1_770_000_000_000;
const MINUTE = 60_000;

function Probe({ active, seen }: { readonly active: boolean; readonly seen: number[] }) {
  const now = useMinuteClock(active);
  seen.push(now);
  return null;
}

describe("useMinuteClock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("快照按分钟取整：同一分钟内不因秒数推进而变", () => {
    vi.useFakeTimers({ now: START });
    const seen: number[] = [];
    const renderer = createRoot();
    act(() => renderer.render(<Probe active seen={seen} />));
    expect(seen.at(-1)).toBe(START - (START % MINUTE));

    act(() => vi.advanceTimersByTime(1_000));
    expect(seen.at(-1)).toBe(START - (START % MINUTE));
    act(() => renderer.unmount());
  });

  it("跨分钟后推进；停钟期间时间照走，恢复订阅第一帧即当前分钟", () => {
    vi.useFakeTimers({ now: START });
    const seen: number[] = [];
    const renderer = createRoot();
    act(() => renderer.render(<Probe active seen={seen} />));
    act(() => vi.advanceTimersByTime(MINUTE));
    expect(seen.at(-1)).toBe(Math.floor((START + MINUTE) / MINUTE) * MINUTE);

    act(() => renderer.render(<Probe active={false} seen={seen} />));
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(START + 10 * MINUTE);
    seen.length = 0;
    act(() => renderer.render(<Probe active seen={seen} />));
    for (const value of seen)
      expect(value).toBe(Math.floor((START + 10 * MINUTE) / MINUTE) * MINUTE);
    act(() => renderer.unmount());
  });
});
