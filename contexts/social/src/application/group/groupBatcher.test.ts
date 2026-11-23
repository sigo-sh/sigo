import { describe, expect, it } from "vitest";

import { createGroupBatcher } from "./groupBatcher";

function harness(windowMs = 100) {
  let now = 0;
  const timers: { fn: () => void; at: number }[] = [];
  const flushed: number[][] = [];
  const pendingFlushes: (() => void)[] = [];
  let holdFlush = false;
  const batcher = createGroupBatcher<number>({
    windowMs,
    now: () => now,
    setTimer: (fn, ms) => timers.push({ fn, at: now + ms }),
    flush: (items) => {
      flushed.push(items);
      if (!holdFlush) return Promise.resolve();
      return new Promise<void>((resolve) => pendingFlushes.push(resolve));
    },
  });
  return {
    batcher,
    flushed,
    timers,
    advance(ms: number) {
      now += ms;
      for (const timer of timers.splice(0).filter((t) => t.at <= now)) timer.fn();
    },
    hold() {
      holdFlush = true;
    },
    release() {
      holdFlush = false;
      for (const resolve of pendingFlushes.splice(0)) resolve();
    },
    get now() {
      return now;
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("合批器", () => {
  it("静默后首条立即发；窗口内到达的合成一批，在窗口尾发", async () => {
    const h = harness();
    h.batcher.push(1);
    expect(h.flushed).toEqual([[1]]);
    await settle();
    h.advance(30);
    h.batcher.push(2);
    h.batcher.push(3);
    expect(h.flushed).toEqual([[1]]);
    expect(h.timers.map((t) => t.at)).toEqual([100]);
    h.advance(70);
    expect(h.flushed).toEqual([[1], [2, 3]]);
  });

  it("每窗口至多一次：上一批还没发完，新到的等它完成后再按窗口发（保序）", async () => {
    const h = harness();
    h.hold();
    h.batcher.push(1);
    h.advance(150);
    h.batcher.push(2);
    // 1 还在飞：2 不并发发出。
    expect(h.flushed).toEqual([[1]]);
    h.release();
    await settle();
    // 已过一个窗口：完成后立即发 2。
    expect(h.flushed).toEqual([[1], [2]]);
  });

  it("发送失败不卡住后续批次", async () => {
    let calls = 0;
    const flushed: number[][] = [];
    const batcher = createGroupBatcher<number>({
      windowMs: 0,
      now: () => 0,
      setTimer: (fn) => fn(),
      flush: async (items) => {
        calls += 1;
        flushed.push(items);
        if (calls === 1) throw new Error("boom");
      },
    });
    batcher.push(1);
    await settle();
    batcher.push(2);
    await settle();
    expect(flushed).toEqual([[1], [2]]);
  });
});
