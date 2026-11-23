import { describe, expect, it } from "vitest";

import { fundingSignDotPaths, type FundingSignDot } from "./fundingSignDots";

const DOT = "m -2 0 a 2 2 0 1 0 4 0 a 2 2 0 1 0 -4 0 Z";

describe("fundingSignDotPaths", () => {
  it("按正负分桶拼圆弧子路径，桶内保留左右时间顺序", () => {
    const paths = fundingSignDotPaths([
      { x: 0, y: 10, isNegative: false },
      { x: 8, y: 20, isNegative: true },
      { x: 16, y: 30, isNegative: false },
    ]);

    expect(paths.positive).toBe(`M 0 10 ${DOT} M 16 30 ${DOT}`);
    expect(paths.negative).toBe(`M 8 20 ${DOT}`);
  });

  it("空点集两桶都不出路径", () => {
    expect(fundingSignDotPaths([])).toEqual({ positive: "", negative: "" });
  });

  it("单点只落进自己那一桶，另一桶留空", () => {
    expect(fundingSignDotPaths([{ x: 4.25, y: 36, isNegative: false }])).toEqual({
      positive: `M 4.25 36 ${DOT}`,
      negative: "",
    });
    expect(fundingSignDotPaths([{ x: 4.25, y: 36, isNegative: true }])).toEqual({
      positive: "",
      negative: `M 4.25 36 ${DOT}`,
    });
  });

  it("全等值（同符号同 y）全部进同一桶，节点数仍是常数", () => {
    const dots: readonly FundingSignDot[] = Array.from({ length: 168 }, (_, index) => ({
      x: index * 2,
      y: 36,
      isNegative: false,
    }));
    const paths = fundingSignDotPaths(dots);

    expect(paths.positive.match(/M /g)).toHaveLength(168);
    expect(paths.negative).toBe("");
  });

  it("半径可覆盖，圆弧尺寸随之变化", () => {
    expect(fundingSignDotPaths([{ x: 0, y: 0, isNegative: false }], 3).positive).toBe(
      "M 0 0 m -3 0 a 3 3 0 1 0 6 0 a 3 3 0 1 0 -6 0 Z",
    );
  });
});
