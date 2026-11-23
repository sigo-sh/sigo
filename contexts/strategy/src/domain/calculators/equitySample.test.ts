import { describe, expect, it } from "vitest";

import type { EquityPoint } from "./backtestSummary";
import { sampleEquityCurve } from "./equitySample";

// 权益曲线降采样（SIGLA-1876：对话里回测卡的迷你线）：按点位等距取，首尾必留；只挑点，不改数值。

function curve(count: number): EquityPoint[] {
  return Array.from({ length: count }, (_, index) => ({
    time: index * 1_000,
    equity: `${10_000 + index}`,
    buyAndHold: "10000",
  }));
}

describe("sampleEquityCurve", () => {
  it("点数不超过上限：原样返回", () => {
    expect(sampleEquityCurve(curve(3), 4)).toEqual(curve(3));
    expect(sampleEquityCurve([], 4)).toEqual([]);
  });

  it("超过上限：等距挑点、首尾必留（10 点取 4 = 第 0、3、6、9 点）", () => {
    const points = curve(10);
    expect(sampleEquityCurve(points, 4)).toEqual([points[0], points[3], points[6], points[9]]);
  });

  it("除不尽时就近取（11 点取 4 = 第 0、3、7、10 点）", () => {
    const points = curve(11);
    expect(sampleEquityCurve(points, 4)).toEqual([points[0], points[3], points[7], points[10]]);
  });
});
