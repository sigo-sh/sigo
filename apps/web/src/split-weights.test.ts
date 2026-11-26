import { describe, expect, it } from "vitest";

import { dragWeights, MIN_PANE_PIXELS, pairPercent } from "./split-weights.ts";

describe("dragWeights", () => {
  it("只改分隔线两侧那一对，两者权重之和不变", () => {
    // 三格 1:1:2，第一条分隔线两侧各 300px，向右拖 150px：前两格变成 450:150。
    const weights = dragWeights({ index: 0, weights: [1, 1, 2], before: 300, after: 300 }, 150);
    expect(weights).toEqual([1.5, 0.5, 2]);
  });

  it("两侧至少留最小宽度", () => {
    const start = { index: 0, weights: [1, 1], before: 400, after: 400 };
    expect(dragWeights(start, 10_000)).toEqual([1.76, 0.24]);
    expect(dragWeights(start, -10_000)).toEqual([0.24, 1.76]);
    expect(MIN_PANE_PIXELS).toBe(96);
  });

  it("权重保留四位小数", () => {
    expect(dragWeights({ index: 1, weights: [1, 1, 1], before: 300, after: 300 }, 100)).toEqual([
      1, 1.3333, 0.6667,
    ]);
  });

  it("没有尺寸时保持原样", () => {
    expect(dragWeights({ index: 0, weights: [2, 1], before: 0, after: 0 }, 50)).toEqual([2, 1]);
  });
});

it("pairPercent 给出左侧所占百分比", () => {
  expect(pairPercent([3, 1], 0)).toBe(75);
  expect(pairPercent([1, 1, 2], 1)).toBe(33);
});
