import { describe, expect, it } from "vitest";

import {
  BOOK_MAX_SIDE_DEPTH,
  BOOK_MIN_SIDE_DEPTH,
  BOOK_ROW_HEIGHT,
  resolveSideDepth,
  resolveSideRowHeight,
} from "./orderBookDepth";

const ROW = BOOK_ROW_HEIGHT;

function depthFor(slotHeight: number): number {
  return resolveSideDepth({
    slotHeight,
    rowHeight: ROW,
    min: BOOK_MIN_SIDE_DEPTH,
    max: BOOK_MAX_SIDE_DEPTH,
  });
}

function stretched(slotHeight: number, sideDepth: number): number {
  return resolveSideRowHeight({ slotHeight, sideDepth, nominalRowHeight: ROW });
}

describe("resolveSideDepth（按档位槽实测高推导单侧档数）", () => {
  it("槽高恰好 N 行时排 N 档，差一点满 N 行时退到 N-1", () => {
    expect(depthFor(ROW * 7)).toBe(7);
    expect(depthFor(ROW * 7 - 0.5)).toBe(6);
    expect(depthFor(ROW * 7 + ROW / 2)).toBe(7);
  });

  it("槽高过剩时封顶每侧 10 档（HL 慢档每侧 20，仍在协议供给内）", () => {
    expect(depthFor(5000)).toBe(BOOK_MAX_SIDE_DEPTH);
    expect(BOOK_MAX_SIDE_DEPTH).toBe(10);
  });

  it("槽放不下一整行时仍排下限 1 档（严格齐平优先，槽内裁切），不返回 0 或负数", () => {
    expect(BOOK_MIN_SIDE_DEPTH).toBe(1);
    expect(depthFor(ROW / 2)).toBe(1);
    expect(depthFor(0)).toBe(1);
    expect(depthFor(-10)).toBe(1);
  });

  it("非有限输入或行高非正时退到下限，不做除零", () => {
    expect(depthFor(Number.NaN)).toBe(BOOK_MIN_SIDE_DEPTH);
    expect(
      resolveSideDepth({
        slotHeight: 600,
        rowHeight: 0,
        min: BOOK_MIN_SIDE_DEPTH,
        max: BOOK_MAX_SIDE_DEPTH,
      }),
    ).toBe(BOOK_MIN_SIDE_DEPTH);
  });
});

describe("resolveSideRowHeight（余高摊回行距）", () => {
  it("floor 剩下的余高摊回每行，槽被行恰好铺满（误差 ≤ 0.01pt/行）", () => {
    const slotHeight = ROW * 7 + 12;
    const depth = depthFor(slotHeight);
    const rowHeight = stretched(slotHeight, depth);
    expect(rowHeight).toBeGreaterThan(ROW);
    expect(slotHeight - rowHeight * depth).toBeGreaterThanOrEqual(0);
    expect(slotHeight - rowHeight * depth).toBeLessThanOrEqual(0.01 * depth);
  });

  it("余高为零时行距不变，且永不压缩到标称值以下", () => {
    expect(stretched(ROW * 7, 7)).toBe(ROW);
    // 槽放不下下限档数时（小屏）不挤行，交给槽的 overflow-hidden 裁切。
    expect(stretched(ROW / 2, 1)).toBe(ROW);
  });

  it("拉长封顶 25%，档数被上限夹住时不会把行距拉得离谱", () => {
    expect(stretched(ROW * 100, BOOK_MAX_SIDE_DEPTH)).toBeCloseTo(ROW * 1.25, 1);
  });

  it("档数为 0、槽高非有限或行高非正时原样返回标称值", () => {
    expect(stretched(600, 0)).toBe(ROW);
    expect(stretched(Number.NaN, 7)).toBe(ROW);
    expect(resolveSideRowHeight({ slotHeight: 600, sideDepth: 7, nominalRowHeight: 0 })).toBe(0);
  });
});
