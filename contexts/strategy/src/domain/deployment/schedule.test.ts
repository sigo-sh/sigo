import { describe, expect, it } from "vitest";

import {
  isArchiveCloseStale,
  liveAfterStopDue,
  liveAfterStopExpired,
  nextLiveSyncAt,
  oldestFreshClose,
} from "./schedule";

// 实盘的分钟对账与停止后补对账的时刻（SIGLA-2045 / 2322）。时刻用整分钟加偏移手写。

const MINUTE = 60_000;
const T = Date.UTC(2031, 2, 1, 2, 0, 0);

describe("归档收盘延迟（SIG-220）", () => {
  it.each([
    ["1m", 5 * MINUTE],
    ["5m", 10 * MINUTE],
    ["15m", 30 * MINUTE],
    ["1h", 120 * MINUTE],
    ["4h", 480 * MINUTE],
    ["1d", 2880 * MINUTE],
  ] as const)("%s 收盘延迟刚好等于上限仍可用，超出 1ms 即落后", (interval, lagLimit) => {
    const deadline = T + lagLimit;
    expect(oldestFreshClose(deadline, interval)).toBe(T);
    expect(isArchiveCloseStale(T, deadline, interval)).toBe(false);
    expect(isArchiveCloseStale(T, deadline + 1, interval)).toBe(true);
  });
});

describe("nextLiveSyncAt：下一个整分钟后 5 秒", () => {
  it("整分钟上、分钟中间、刚过 5 秒", () => {
    expect(nextLiveSyncAt(T)).toBe(T + MINUTE + 5_000);
    expect(nextLiveSyncAt(T + 40_000)).toBe(T + MINUTE + 5_000);
    expect(nextLiveSyncAt(T + 5_000)).toBe(T + MINUTE + 5_000);
  });
});

describe("停止后补对账（SIGLA-2322）", () => {
  const stoppedAt = T + 40_000;

  it("liveAfterStopDue：从停止后的下一次分钟对账起，到停止后 10 分钟（含）为止", () => {
    expect(liveAfterStopDue(stoppedAt, stoppedAt)).toBe(false);
    expect(liveAfterStopDue(stoppedAt, T + MINUTE + 4_999)).toBe(false);
    expect(liveAfterStopDue(stoppedAt, T + MINUTE + 5_000)).toBe(true);
    expect(liveAfterStopDue(stoppedAt, stoppedAt + 10 * MINUTE)).toBe(true);
    expect(liveAfterStopDue(stoppedAt, stoppedAt + 10 * MINUTE + 1)).toBe(false);
  });

  it("liveAfterStopExpired：停止满 5 分钟（含）这一次还没对上就放弃", () => {
    expect(liveAfterStopExpired(stoppedAt, stoppedAt + 5 * MINUTE - 1)).toBe(false);
    expect(liveAfterStopExpired(stoppedAt, stoppedAt + 5 * MINUTE)).toBe(true);
  });
});
