import { describe, expect, it } from "vitest";

import { areaCurvePoints, pointsToAreaPath, pointsToPolyline } from "./areaCurveMath";

describe("areaCurvePoints", () => {
  it("空序列 → []", () => {
    expect(areaCurvePoints([], 100, 50)).toEqual([]);
  });

  it("宽/高 <= 0 → []（布局未量好）", () => {
    expect(areaCurvePoints([1, 2], 0, 50)).toEqual([]);
    expect(areaCurvePoints([1, 2], 100, 0)).toEqual([]);
  });

  it("升序两点：x 铺满全宽，y 反转（高值在上 y 小）", () => {
    expect(areaCurvePoints([0, 10], 100, 50, 0)).toEqual([
      { x: 0, y: 50 },
      { x: 100, y: 0 },
    ]);
  });

  it("降序两点：高值在上", () => {
    expect(areaCurvePoints([10, 0], 100, 50, 0)).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 50 },
    ]);
  });

  it("全等值（range=0）→ 垂直居中平线", () => {
    expect(areaCurvePoints([5, 5, 5], 100, 50, 0)).toEqual([
      { x: 0, y: 25 },
      { x: 50, y: 25 },
      { x: 100, y: 25 },
    ]);
  });

  it("单点 → 复制成两点画贯穿全宽平线", () => {
    expect(areaCurvePoints([7], 100, 50, 0)).toEqual([
      { x: 0, y: 25 },
      { x: 100, y: 25 },
    ]);
  });

  it("pad 把曲线收进内边距", () => {
    // pad=5, innerH=40：min 在 y=pad+innerH=45，max 在 y=pad=5
    expect(areaCurvePoints([0, 10], 100, 50, 5)).toEqual([
      { x: 0, y: 45 },
      { x: 100, y: 5 },
    ]);
  });
});

describe("pointsToPolyline", () => {
  it("点集 → 'x,y x,y' 字符串", () => {
    expect(
      pointsToPolyline([
        { x: 0, y: 50 },
        { x: 100, y: 0 },
      ]),
    ).toBe("0,50 100,0");
  });

  it("空 → 空串", () => {
    expect(pointsToPolyline([])).toBe("");
  });
});

describe("pointsToAreaPath", () => {
  it("全等 y 点集不生成面积填充路径", () => {
    expect(
      pointsToAreaPath(
        [
          { x: 0, y: 25 },
          { x: 50, y: 25 },
          { x: 100, y: 25 },
        ],
        50,
      ),
    ).toBe("");
  });

  it("折线 + 落底封口", () => {
    expect(
      pointsToAreaPath(
        [
          { x: 0, y: 50 },
          { x: 100, y: 0 },
        ],
        50,
      ),
    ).toBe("M0,50 L100,0 L100,50 L0,50 Z");
  });

  it("空点集 → 空串", () => {
    expect(pointsToAreaPath([], 50)).toBe("");
  });
});
