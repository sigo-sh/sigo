import { describe, expect, it } from "vitest";

import {
  pointsToAreaPath,
  pointsToLinePath,
  probabilityCurvePoints,
  probabilityToY,
  type ProbabilityPlotBox,
} from "./probabilityCurveMath";

const box: ProbabilityPlotBox = { width: 100, height: 200, padTop: 10 };

describe("probabilityToY", () => {
  it("把 0 画在底边、axisMax 画在顶边（y 轴反转）", () => {
    expect(probabilityToY(0, 1, box)).toBe(210);
    expect(probabilityToY(1, 1, box)).toBe(10);
    expect(probabilityToY(0.5, 1, box)).toBe(110);
  });

  it("按 axisMax 缩放——自适应轴上 35% 在 40% 轴上落 7/8 高", () => {
    expect(probabilityToY(0.4, 0.4, box)).toBe(10);
    expect(probabilityToY(0.2, 0.4, box)).toBe(110);
  });

  it("越界概率钳制进绘图区（上游给的是快照，不信任它一定 ≤ axisMax）", () => {
    expect(probabilityToY(1.5, 1, box)).toBe(10);
    expect(probabilityToY(-1, 1, box)).toBe(210);
  });

  it("退化的 axisMax 压到底边而不是产出 NaN/Infinity", () => {
    expect(probabilityToY(0.5, 0, box)).toBe(210);
  });
});

describe("probabilityCurvePoints", () => {
  const extent = [100, 200] as const;

  it("时间铺满绘图区宽，两条线共用同一套域 ⇒ 同一时刻落同一个 x", () => {
    const a = probabilityCurvePoints([{ t: 150, probability: 0.5 }], extent, 1, box);
    const b = probabilityCurvePoints([{ t: 150, probability: 0.9 }], extent, 1, box);
    expect(a[0]?.x).toBe(50);
    expect(b[0]?.x).toBe(50);
    expect(a[0]?.y).not.toBe(b[0]?.y);
  });

  it("时间跨度为 0（单采样点）画在最右端——那是此刻的读数", () => {
    const points = probabilityCurvePoints([{ t: 100, probability: 0.5 }], [100, 100], 1, box);
    expect(points[0]?.x).toBe(100);
  });

  it("空点集 / 零宽容器 → 空数组（调用方省略该线，不画空线）", () => {
    expect(probabilityCurvePoints([], extent, 1, box)).toEqual([]);
    expect(
      probabilityCurvePoints([{ t: 150, probability: 0.5 }], extent, 1, { ...box, width: 0 }),
    ).toEqual([]);
  });
});

describe("path 串", () => {
  it("折线首点 M、其余 L", () => {
    expect(
      pointsToLinePath([
        { x: 0, y: 1 },
        { x: 2, y: 3 },
      ]),
    ).toBe("M0,1 L2,3");
  });

  it("区域路径落到基线并闭合", () => {
    expect(
      pointsToAreaPath(
        [
          { x: 0, y: 1 },
          { x: 2, y: 3 },
        ],
        210,
      ),
    ).toBe("M0,1 L2,3 L2,210 L0,210 Z");
  });

  it("空点集 → 空串（两个 path 都不渲）", () => {
    expect(pointsToLinePath([])).toBe("");
    expect(pointsToAreaPath([], 210)).toBe("");
  });
});
