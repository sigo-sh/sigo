import { describe, expect, it } from "vitest";

import { SlidingWindowOrderRecoveryRateBudget } from "./OrderRecoveryRateBudget";

describe("SlidingWindowOrderRecoveryRateBudget", () => {
  it("同一窗口内跨提交共享 weight 上限，窗口过期后释放额度", () => {
    const budget = new SlidingWindowOrderRecoveryRateBudget({
      maxWeight: 6,
      windowMs: 60_000,
    });

    expect(budget.tryConsume(2, 1_000)).toBe(true);
    expect(budget.tryConsume(2, 2_000)).toBe(true);
    expect(budget.tryConsume(2, 3_000)).toBe(true);
    expect(budget.tryConsume(2, 4_000)).toBe(false);
    expect(budget.tryConsume(2, 61_001)).toBe(true);
  });

  it("拒绝单次 weight 超过整个窗口预算", () => {
    const budget = new SlidingWindowOrderRecoveryRateBudget({
      maxWeight: 6,
      windowMs: 60_000,
    });

    expect(budget.tryConsume(8, 0)).toBe(false);
  });
});
