import { describe, expect, it } from "vitest";

import { BLOCKIE_GRID, computeBlockie, oklchToRgb } from "./blockieMath";

const ADDR_A = "0x0f47b8d0a1c2e3f4a5b6c7d8e9f0a1b2c3d4e5f6";
const ADDR_B = "0x7fea1234567890abcdef1234567890abcdef1234";

describe("computeBlockie", () => {
  it("确定性：同地址 → 同 cells/同色", () => {
    expect(computeBlockie(ADDR_A)).toEqual(computeBlockie(ADDR_A));
  });

  it("不同地址 → 不同结果", () => {
    const a = computeBlockie(ADDR_A);
    const b = computeBlockie(ADDR_B);
    // cells 或配色至少一项不同
    expect(JSON.stringify(a) === JSON.stringify(b)).toBe(false);
  });

  it("cells = 25 个布尔", () => {
    const { cells } = computeBlockie(ADDR_A);
    expect(cells).toHaveLength(BLOCKIE_GRID * BLOCKIE_GRID);
    expect(cells.every((c) => typeof c === "boolean")).toBe(true);
  });

  it("左右镜像对称（每行 col0==col4、col1==col3）", () => {
    const { cells } = computeBlockie(ADDR_A);
    const n = BLOCKIE_GRID;
    for (let y = 0; y < n; y++) {
      expect(cells[y * n + 0]).toBe(cells[y * n + 4]);
      expect(cells[y * n + 1]).toBe(cells[y * n + 3]);
    }
  });

  it("配色照稿 oklch(0.28 0.06 h) / oklch(0.72 0.13 h+35)，换算成 RN 可用的 rgb 字符串", () => {
    const { bg, fg } = computeBlockie(ADDR_A);
    expect(bg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(fg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  });

  it("oklchToRgb：无彩度时 L=1 为白、L=0 为黑；已知样本对齐 CSS Color 4 换算", () => {
    expect(oklchToRgb(1, 0, 0)).toBe("rgb(255, 255, 255)");
    expect(oklchToRgb(0, 0, 0)).toBe("rgb(0, 0, 0)");
    // oklch(0.628 0.2577 29.23) ≈ sRGB 纯红
    expect(oklchToRgb(0.628, 0.2577, 29.23)).toBe("rgb(255, 0, 0)");
  });

  it("空地址不崩", () => {
    expect(() => computeBlockie("")).not.toThrow();
    const { cells } = computeBlockie("");
    expect(cells).toHaveLength(25);
  });
});
