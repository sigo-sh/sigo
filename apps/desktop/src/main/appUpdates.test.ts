import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { APP_UPDATE_CHECK_INTERVAL_MS, createAppUpdates } from "./appUpdates";

const HOUR = 60 * 60 * 1000;

describe("createAppUpdates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("每 4 小时检查一次（ADR-0210 §7）", () => {
    expect(APP_UPDATE_CHECK_INTERVAL_MS).toBe(4 * HOUR);
  });

  it("启动即查一次，之后每个间隔再查；stop 后不再查", async () => {
    const check = vi.fn(() => Promise.resolve());
    const updates = createAppUpdates({ check, notifyReady: vi.fn(), intervalMs: 4 * HOUR });

    updates.start();
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4 * HOUR);
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4 * HOUR);
    expect(check).toHaveBeenCalledTimes(3);

    updates.stop();
    await vi.advanceTimersByTimeAsync(8 * HOUR);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("checkNow 立刻查一轮（最低版本闸拒了本版本，ADR-0319 §6），在途时同样不重叠", async () => {
    let finish: (() => void) | undefined;
    const check = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const updates = createAppUpdates({ check, notifyReady: vi.fn(), intervalMs: 4 * HOUR });

    updates.checkNow();
    updates.checkNow();
    expect(check).toHaveBeenCalledTimes(1);
    finish?.();
    await vi.advanceTimersByTimeAsync(0);
    updates.checkNow();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("上一次检查还在跑（慢网下载中）时到点不重叠发起", async () => {
    let finish: (() => void) | undefined;
    const check = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const updates = createAppUpdates({ check, notifyReady: vi.fn(), intervalMs: HOUR });

    updates.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(check).toHaveBeenCalledTimes(1);

    finish?.();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("检查失败（断网 / feed 404）只上报，不打断后续检查", async () => {
    const onError = vi.fn();
    const check = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    const updates = createAppUpdates({ check, notifyReady: vi.fn(), intervalMs: HOUR, onError });

    updates.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledWith(new Error("offline"));
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("下好的版本记为待安装；同一版本重复下好（每轮检查都会再报）只通知一次", () => {
    const notifyReady = vi.fn();
    const updates = createAppUpdates({ check: vi.fn(), notifyReady, intervalMs: HOUR });

    expect(updates.readyVersion()).toBeNull();
    updates.downloaded("1.0.42");
    updates.downloaded("1.0.42");
    expect(updates.readyVersion()).toBe("1.0.42");
    expect(notifyReady.mock.calls).toEqual([["1.0.42"]]);

    updates.downloaded("1.0.43");
    expect(updates.readyVersion()).toBe("1.0.43");
    expect(notifyReady.mock.calls).toEqual([["1.0.42"], ["1.0.43"]]);
  });
});
