import { describe, expect, it } from "vitest";

import { leverageTickValues } from "./leverageTicks";

describe("leverageTickValues", () => {
  it("maxLeverage=50（稿示例）产出 1/13/25/38/50", () => {
    expect(leverageTickValues(50)).toEqual([1, 13, 25, 38, 50]);
  });

  it("maxLeverage=25（ETH）产出 1/6/13/19/25", () => {
    expect(leverageTickValues(25)).toEqual([1, 6, 13, 19, 25]);
  });

  it("maxLeverage=10（AVAX）产出 1/3/5/8/10", () => {
    expect(leverageTickValues(10)).toEqual([1, 3, 5, 8, 10]);
  });

  it("末档恒等于 maxLeverage，首档恒为 1", () => {
    const ticks = leverageTickValues(7);
    expect(ticks[0]).toBe(1);
    expect(ticks.at(-1)).toBe(7);
    expect(ticks).toHaveLength(5);
  });

  it("maxLeverage=1 时不产出 0x（四舍五入会把内部档算到 0，夹到 1）", () => {
    expect(leverageTickValues(1)).toEqual([1, 1, 1, 1, 1]);
  });

  it("极小 maxLeverage 下任意一档都不低于 1", () => {
    for (let max = 1; max <= 4; max += 1) {
      expect(Math.min(...leverageTickValues(max))).toBeGreaterThanOrEqual(1);
    }
  });
});
