import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { calcInitialMargin, calcInitialMarginRate } from "./IMCalculator";

describe("IMCalculator — calcInitialMargin", () => {
  it("HL doc fixture：10x, $10000 notional → $1000 IM", () => {
    // notional $10000 = 1 × 10000 → IM = 10000 / 10 = 1000
    const im = calcInitialMargin({ absSize: "1", price: "10000", leverage: 10 });
    expect(im.toFixed()).toBe("1000");
  });

  it("leverage = 1 → IM 等于 notional", () => {
    const im = calcInitialMargin({ absSize: "0.5", price: "2000", leverage: 1 });
    expect(im.toFixed()).toBe("1000");
  });

  it("BigNumber 精度：0.1 × 2311 / 10 = 23.11（不丢小数）", () => {
    const im = calcInitialMargin({ absSize: "0.1", price: "2311", leverage: 10 });
    expect(im.toFixed()).toBe("23.11");
  });

  it("absSize 取绝对值（短仓也用 |size|）", () => {
    const im = calcInitialMargin({ absSize: "-2", price: "100", leverage: 10 });
    expect(im.toFixed()).toBe("20");
  });

  it("leverage ≤ 0 守卫", () => {
    expect(calcInitialMargin({ absSize: "1", price: "100", leverage: 0 }).toFixed()).toBe("0");
    expect(calcInitialMargin({ absSize: "1", price: "100", leverage: -5 }).toFixed()).toBe("0");
  });

  it("空串 / NaN 字符串 → 0（不抛 NaN）", () => {
    expect(calcInitialMargin({ absSize: "", price: "100", leverage: 10 }).toFixed()).toBe("0");
    expect(calcInitialMargin({ absSize: "abc", price: "100", leverage: 10 }).toFixed()).toBe("0");
  });

  it("接受 BigNumber 实例", () => {
    const im = calcInitialMargin({
      absSize: new BigNumber("2"),
      price: new BigNumber("500"),
      leverage: 5,
    });
    expect(im.toFixed()).toBe("200");
  });
});

describe("IMCalculator — calcInitialMarginRate", () => {
  it("1/leverage", () => {
    expect(calcInitialMarginRate(10).toFixed()).toBe("0.1");
    expect(calcInitialMarginRate(40).toFixed()).toBe("0.025");
    expect(calcInitialMarginRate(1).toFixed()).toBe("1");
  });

  it("leverage ≤ 0 → 0", () => {
    expect(calcInitialMarginRate(0).toFixed()).toBe("0");
    expect(calcInitialMarginRate(-3).toFixed()).toBe("0");
  });
});
