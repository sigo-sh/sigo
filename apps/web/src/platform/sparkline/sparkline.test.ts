import { describe, expect, it } from "vitest";

import type { Candle } from "@sigla/shared-kernel";

import { SPARKLINE_GEOMETRY, sparklinePoints } from "./sparkline";

/** 只有 `c` 参与迷你线；其余字段填成合法的中立 Candle。 */
function candles(closes: string[]): Candle[] {
  return closes.map((c, index) => ({
    t: index * 3_600_000,
    T: (index + 1) * 3_600_000,
    s: "BTC",
    i: "1h" as const,
    o: c,
    c,
    h: c,
    l: c,
    v: "1",
    n: 1,
  }));
}

const ys = (points: string) => points.split(" ").map((p) => Number(p.split(",")[1]));
const xs = (points: string) => points.split(" ").map((p) => Number(p.split(",")[0]));

describe("sparklinePoints", () => {
  it("最低价落在画布底、最高价落在顶（SVG y 轴朝下 ⇒ 高价 y 小）", () => {
    const points = sparklinePoints(candles(["100", "110", "90"]))!;

    expect(ys(points)).toEqual([
      SPARKLINE_GEOMETRY.height / 2, // 100 = 区间中点
      0, // 110 = 最高
      SPARKLINE_GEOMETRY.height, // 90 = 最低
    ]);
  });

  it("x 从 0 均匀铺到画布宽度", () => {
    const points = sparklinePoints(candles(["1", "2", "3", "4", "5"]))!;
    const x = xs(points);

    expect(x[0]).toBe(0);
    expect(x.at(-1)).toBe(SPARKLINE_GEOMETRY.width);
    expect(x).toHaveLength(5);
  });

  it("不足两根 → null（画不出走势就不画，不补一条编出来的线）", () => {
    expect(sparklinePoints(candles(["100"]))).toBeNull();
    expect(sparklinePoints([])).toBeNull();
  });

  it("坏值（NaN / ≤0）被剔除；剔到不足两根 → null", () => {
    expect(sparklinePoints(candles(["abc", "0", "100"]))).toBeNull();
    expect(ys(sparklinePoints(candles(["abc", "100", "200"]))!)).toEqual([
      SPARKLINE_GEOMETRY.height,
      0,
    ]);
  });

  it("24h 没动过 → 一条居中的水平线（那是真相，不是缺数据，也不许除零)", () => {
    const points = sparklinePoints(candles(["100", "100", "100"]))!;

    expect(ys(points)).toEqual([8, 8, 8]);
    expect(ys(points).every(Number.isFinite)).toBe(true);
  });

  it("y 轴按本行自己的 [min,max] 归一化——不同量级的行形状可比", () => {
    const cheap = ys(sparklinePoints(candles(["1", "2", "1.5"]))!);
    const rich = ys(sparklinePoints(candles(["10000", "20000", "15000"]))!);

    expect(cheap).toEqual(rich);
  });
});
