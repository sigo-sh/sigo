import { describe, expect, it } from "vitest";

import { fundingChartGeometry } from "./fundingChartGeometry";

describe("fundingChartGeometry", () => {
  it("把正负值投影到零线上下并保留左右时间顺序", () => {
    const geometry = fundingChartGeometry([0.01, -0.02, 0.03], 300, 80);

    expect(geometry.points).toHaveLength(3);
    expect(geometry.points[0]?.x).toBe(0);
    expect(geometry.points[2]?.x).toBe(300);
    expect(geometry.points[0]?.y).toBeLessThan(geometry.zeroY);
    expect(geometry.points[1]?.y).toBeGreaterThan(geometry.zeroY);
    expect(geometry.points[2]?.y).toBeLessThan(geometry.zeroY);
  });

  it("全正、全负与单点仍以零为共同语义基线", () => {
    const positive = fundingChartGeometry([0.01, 0.02], 100, 50);
    const negative = fundingChartGeometry([-0.01, -0.02], 100, 50);
    const single = fundingChartGeometry([0.01], 100, 50);

    expect(positive.points.every((point) => point.y < positive.zeroY)).toBe(true);
    expect(negative.points.every((point) => point.y > negative.zeroY)).toBe(true);
    expect(single.points).toHaveLength(2);
    expect(single.points[0]?.x).toBe(0);
    expect(single.points[1]?.x).toBe(100);
  });

  it("空数据或无效视口不生成几何", () => {
    expect(fundingChartGeometry([], 100, 50).points).toEqual([]);
    expect(fundingChartGeometry([0.01], 0, 50).points).toEqual([]);
  });
});
