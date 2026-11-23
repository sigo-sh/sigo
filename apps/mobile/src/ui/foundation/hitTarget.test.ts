import { describe, expect, it } from "vitest";

import { hitSlopFor, verticalHitSlop } from "./hitTarget";

describe("最小命中区 44（ADR-0203 决策 5）", () => {
  it.each([
    [28, 8],
    [34.33, 5],
    [36, 4],
    [44, 0],
    [50.33, 0],
  ])("边长 %s ⇒ 每侧补 %s", (side, slop) => {
    expect(hitSlopFor(side)).toBe(slop);
  });

  it("verticalHitSlop：只补上下", () => {
    expect(verticalHitSlop(32)).toEqual({ top: 6, bottom: 6 });
  });
});
