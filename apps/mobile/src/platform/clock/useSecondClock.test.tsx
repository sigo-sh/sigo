// 秒级墙钟：停钟期间时间照走，恢复订阅后**第一帧**就得是当前时间——不能先画停钟那一刻的旧值再跳。
import { act } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSecondClock } from "./useSecondClock";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const START = 1_770_000_000_000;

function Probe({ active, seen }: { readonly active: boolean; readonly seen: number[] }) {
  const now = useSecondClock(active);
  seen.push(now);
  return null;
}

describe("useSecondClock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("停钟 10 分钟后恢复：每一次渲染读到的都是当前时间，没有旧值帧", () => {
    vi.useFakeTimers({ now: START });
    const seen: number[] = [];
    const renderer = createRoot();
    act(() => renderer.render(<Probe active seen={seen} />));
    act(() => renderer.render(<Probe active={false} seen={seen} />));
    expect(vi.getTimerCount()).toBe(0);

    vi.setSystemTime(START + 600_000);
    seen.length = 0;
    act(() => renderer.render(<Probe active seen={seen} />));

    expect(seen.length).toBeGreaterThan(0);
    for (const value of seen) expect(value).toBe(START + 600_000);
    act(() => renderer.unmount());
  });

  it("活跃期间逐秒推进，末个订阅者离开即停 interval", () => {
    vi.useFakeTimers({ now: START });
    const seen: number[] = [];
    const renderer = createRoot();
    act(() => renderer.render(<Probe active seen={seen} />));
    act(() => vi.advanceTimersByTime(1000));

    expect(seen.at(-1)).toBe(START + 1000);
    act(() => renderer.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });
});
