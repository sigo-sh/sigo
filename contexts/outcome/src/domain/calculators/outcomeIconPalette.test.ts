import { describe, expect, it } from "vitest";

import { outcomeHashPaletteIndex, outcomeRowPaletteIndex } from "./outcomeIconPalette";

describe("outcomeHashPaletteIndex", () => {
  it("同一种子恒定选同一色板序号", () => {
    const first = outcomeHashPaletteIndex("BTC");
    const second = outcomeHashPaletteIndex("BTC");
    expect(first).toBe(second);
  });

  it("序号恒落在 0~3", () => {
    for (const seed of ["BTC", "xyz:AAPL", "question:1", "standalone:77", ""]) {
      const index = outcomeHashPaletteIndex(seed);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(4);
    }
  });

  it("足够多的不同种子会分散到不止一个序号（不是恒定单色）", () => {
    const indices = new Set(
      ["BTC", "ETH", "SOL", "xyz:AAPL", "question:1", "question:2", "standalone:77"].map(
        outcomeHashPaletteIndex,
      ),
    );
    expect(indices.size).toBeGreaterThan(1);
  });
});

describe("outcomeRowPaletteIndex", () => {
  it("结果数 ≤4 时按原始位置（positionInQuestion）选色，不受概率排名影响", () => {
    // 位置 2 的结果即使排名第 0（概率最高），色板序号仍取位置 2。
    expect(outcomeRowPaletteIndex(4, 2, 0)).toBe(2);
    expect(outcomeRowPaletteIndex(3, 0, 2)).toBe(0);
  });

  it("结果数 >4 时按概率排名（rankByChance）选色，不受原始位置影响", () => {
    expect(outcomeRowPaletteIndex(5, 4, 1)).toBe(1);
    expect(outcomeRowPaletteIndex(6, 0, 3)).toBe(3);
  });

  it("排名超出色板长度（结果数 >4 且 rank ≥4）→ undefined，壳渲空心圆框", () => {
    expect(outcomeRowPaletteIndex(6, 5, 4)).toBeUndefined();
    expect(outcomeRowPaletteIndex(8, 7, 7)).toBeUndefined();
  });
});
