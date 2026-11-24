import { describe, expect, it } from "vitest";

import { BLOCKIE_GRID, computeBlockie, oklchToRgb } from "./blockieMath";

const ADDR_A = "0x0f47b8d0a1c2e3f4a5b6c7d8e9f0a1b2c3d4e5f6";
const ADDR_B = "0x7fea1234567890abcdef1234567890abcdef1234";

describe("computeBlockie", () => {
  it("确定性：同地址 → 同 cells / 同色；不同地址不同结果", () => {
    expect(computeBlockie(ADDR_A)).toEqual(computeBlockie(ADDR_A));
    expect(JSON.stringify(computeBlockie(ADDR_A))).not.toBe(
      JSON.stringify(computeBlockie(ADDR_B)),
    );
  });

  it("cells = 25 个布尔且左右镜像对称", () => {
    const { cells } = computeBlockie(ADDR_A);
    expect(cells).toHaveLength(BLOCKIE_GRID * BLOCKIE_GRID);
    const n = BLOCKIE_GRID;
    for (let y = 0; y < n; y++) {
      expect(cells[y * n + 0]).toBe(cells[y * n + 4]);
      expect(cells[y * n + 1]).toBe(cells[y * n + 3]);
    }
  });

  it("配色是可被 RN fill 使用的 rgb 字符串", () => {
    const { bg, fg } = computeBlockie(ADDR_A);
    expect(bg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(fg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  });

  it("oklchToRgb 已知样本对齐 CSS Color 4", () => {
    expect(oklchToRgb(1, 0, 0)).toBe("rgb(255, 255, 255)");
    expect(oklchToRgb(0, 0, 0)).toBe("rgb(0, 0, 0)");
    expect(oklchToRgb(0.628, 0.2577, 29.23)).toBe("rgb(255, 0, 0)");
  });

  it("空地址不崩", () => {
    expect(() => computeBlockie("")).not.toThrow();
    expect(computeBlockie("").cells).toHaveLength(25);
  });
});
