import { describe, expect, it } from "vitest";

import { areaCurvePoints, pointsToAreaPath, pointsToPolyline } from "./areaCurveMath.ts";

describe("areaCurvePoints", () => {
  it("空序列 → []", () => {
    expect(areaCurvePoints([], 100, 50)).toEqual([]);
  });

  it("宽/高 <= 0 → []", () => {
    expect(areaCurvePoints([1, 2], 0, 50)).toEqual([]);
    expect(areaCurvePoints([1, 2], 100, 0)).toEqual([]);
  });

  it("升序两点：x 铺满全宽，y 反转（高值在上 y 小）", () => {
    expect(areaCurvePoints([0, 10], 100, 50, 0)).toEqual([
      { x: 0, y: 50 },
      { x: 100, y: 0 },
    ]);
  });

  it("全等值垂直居中；单点复制成两点平线", () => {
    expect(areaCurvePoints([5, 5, 5], 100, 50, 0)).toEqual([
      { x: 0, y: 25 },
      { x: 50, y: 25 },
      { x: 100, y: 25 },
    ]);
    expect(areaCurvePoints([7], 100, 50, 0)).toEqual([
      { x: 0, y: 25 },
      { x: 100, y: 25 },
    ]);
  });

  it("pad 把曲线收进内边距", () => {
    expect(areaCurvePoints([0, 10], 100, 50, 5)).toEqual([
      { x: 0, y: 45 },
      { x: 100, y: 5 },
    ]);
  });
});

describe("pointsToPolyline / pointsToAreaPath", () => {
  it("polyline 为 x,y 序列", () => {
    expect(
      pointsToPolyline([
        { x: 0, y: 50 },
        { x: 100, y: 0 },
      ]),
    ).toBe("0,50 100,0");
  });

  it("area path 折线 + 落底封口；全等 y / 空点集为空串", () => {
    expect(
      pointsToAreaPath(
        [
          { x: 0, y: 50 },
          { x: 100, y: 0 },
        ],
        50,
      ),
    ).toBe("M0,50 L100,0 L100,50 L0,50 Z");
    expect(
      pointsToAreaPath(
        [
          { x: 0, y: 25 },
          { x: 100, y: 25 },
        ],
        50,
      ),
    ).toBe("");
    expect(pointsToAreaPath([], 50)).toBe("");
  });
});
