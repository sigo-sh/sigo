import { describe, expect, it } from "vitest";

import { checkSlotOffsetMs, isCheckDue, nextCheckAt } from "./checkCadence";

const MIN = 60_000;

describe("nextCheckAt", () => {
  it("节拍 = 间隔整倍数 + 按 user_id 的固定偏移；恒取此刻之后（不补跑）", () => {
    const offset = checkSlotOffsetMs("user-a", 5);
    expect(offset % 1000).toBe(0);
    expect(offset).toBeGreaterThanOrEqual(0);
    expect(offset).toBeLessThan(5 * MIN);
    const base = Date.parse("2026-10-24T08:00:00.000Z");
    const first = nextCheckAt("user-a", 5, new Date(base));
    expect((first.getTime() - offset) % (5 * MIN)).toBe(0);
    expect(first.getTime()).toBeGreaterThan(base);
    expect(first.getTime() - base).toBeLessThanOrEqual(5 * MIN);
    // 正好落在节拍上 → 下一拍；晚了 1 小时 → 跳过错过的，直接取此刻之后那一拍
    expect(nextCheckAt("user-a", 5, first).getTime()).toBe(first.getTime() + 5 * MIN);
    const late = new Date(first.getTime() + 60 * MIN + 1);
    expect(nextCheckAt("user-a", 5, late).getTime()).toBe(first.getTime() + 65 * MIN);
  });

  it("不同所有者摊开（不全挤在整点）", () => {
    const offsets = new Set(
      Array.from({ length: 50 }, (_, i) => checkSlotOffsetMs(`user-${String(i)}`, 60)),
    );
    expect(offsets.size).toBeGreaterThan(45);
  });
});

describe("isCheckDue", () => {
  const last = "2026-10-24T08:00:00.000Z";
  const at = (minutes: number) => new Date(Date.parse(last) + minutes * MIN);

  it("没失败过：每拍都检查", () => {
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 0 }, 5, at(5))).toBe(true);
  });

  it("连续失败 k 次：等 间隔 × 2^k，封顶 60 min", () => {
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 1 }, 5, at(5))).toBe(false);
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 1 }, 5, at(10))).toBe(true);
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 3 }, 5, at(35))).toBe(false);
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 3 }, 5, at(40))).toBe(true);
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 9 }, 5, at(60))).toBe(true);
    expect(isCheckDue({ lastCheckedAt: last, checkFailures: 9 }, 60, at(60))).toBe(true);
  });
});
