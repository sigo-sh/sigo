import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CoreReconnect, reconnectDelay } from "./core-reconnect.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("reconnectDelay", () => {
  it("每次翻倍，30 秒封顶", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map(reconnectDelay)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000,
    ]);
  });
});

describe("CoreReconnect", () => {
  it("失败后倒计时，到点重读并计一次重试", () => {
    const reconnect = new CoreReconnect();
    const retry = vi.fn();
    reconnect.failed(retry);
    expect(reconnect.getSnapshot()).toMatchObject({ lost: true, retries: 0, secondsLeft: 1 });
    vi.advanceTimersByTime(999);
    expect(retry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reconnect.getSnapshot()).toMatchObject({ retries: 1, secondsLeft: undefined });

    // 第二次失败等 2 秒，倒计时逐秒减少。
    reconnect.failed(retry);
    expect(reconnect.getSnapshot().secondsLeft).toBe(2);
    vi.advanceTimersByTime(1_000);
    expect(reconnect.getSnapshot().secondsLeft).toBe(1);
    vi.advanceTimersByTime(1_000);
    expect(retry).toHaveBeenCalledTimes(2);
    reconnect.failed(retry);
    expect(reconnect.getSnapshot()).toMatchObject({ retries: 2, secondsLeft: 4 });
    reconnect.dispose();
  });

  it("已经排着时再次失败不重排", () => {
    const reconnect = new CoreReconnect();
    const retry = vi.fn();
    reconnect.failed(retry);
    vi.advanceTimersByTime(600);
    reconnect.failed(retry);
    vi.advanceTimersByTime(400);
    expect(retry).toHaveBeenCalledTimes(1);
    reconnect.dispose();
  });

  it("立即重连不等倒计时；恢复后清零并记一次恢复", () => {
    const reconnect = new CoreReconnect();
    const retry = vi.fn();
    const listener = vi.fn();
    reconnect.subscribe(listener);
    reconnect.failed(retry);
    reconnect.retryNow();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reconnect.getSnapshot().retries).toBe(1);
    reconnect.succeeded();
    expect(reconnect.getSnapshot()).toEqual({
      lost: false,
      retries: 0,
      secondsLeft: undefined,
      recoveries: 1,
    });
    // 恢复后旧的定时器不会再触发重读。
    vi.advanceTimersByTime(60_000);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalled();
    reconnect.dispose();
  });

  it("没断开时成功和立即重连都不改快照", () => {
    const reconnect = new CoreReconnect();
    const before = reconnect.getSnapshot();
    reconnect.succeeded();
    reconnect.retryNow();
    expect(reconnect.getSnapshot()).toBe(before);
  });
});
