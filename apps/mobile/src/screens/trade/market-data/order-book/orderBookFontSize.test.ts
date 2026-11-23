import { describe, expect, it } from "vitest";

import { resolveBookFontSize } from "./orderBookFontSize";

describe("resolveBookFontSize", () => {
  it("放得下就保持基准字号（ETH 这类短价格）", () => {
    expect(resolveBookFontSize({ length: 6, boxWidth: 52, baseFontSize: 10 })).toBe(10);
  });

  it("放不下按字符数降字号（PEPE 这类 10 字符长价格）", () => {
    const pepe = resolveBookFontSize({ length: 10, boxWidth: 52, baseFontSize: 10 });
    expect(pepe).toBeLessThan(10);
    expect(pepe).toBeGreaterThanOrEqual(6);
  });

  it("格子越宽同一串价格降得越少（中缝 94pt vs 价格列 52pt）", () => {
    expect(resolveBookFontSize({ length: 10, boxWidth: 94, baseFontSize: 15 })).toBeGreaterThan(
      resolveBookFontSize({ length: 10, boxWidth: 52, baseFontSize: 10 }),
    );
  });

  it("触底即停，不返回 0 或负数（再放不下交给截断）", () => {
    expect(resolveBookFontSize({ length: 200, boxWidth: 52, baseFontSize: 10 })).toBe(6);
  });

  it("空串不做除零", () => {
    expect(resolveBookFontSize({ length: 0, boxWidth: 52, baseFontSize: 10 })).toBe(10);
  });
});
