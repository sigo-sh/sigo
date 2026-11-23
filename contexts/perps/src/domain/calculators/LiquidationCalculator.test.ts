import { describe, expect, it } from "vitest";

import { calcLiquidationDistance, calcLiquidationPrice } from "./LiquidationCalculator";

describe("LiquidationCalculator — HL 公式 worked examples", () => {
  // 工作例：long 1 BTC, entry=50000, lev=10, isolated。
  //   IM = 50000/10 = 5000
  //   MMR = 1/(2×10) = 0.05
  //   mm_required = 1 × 50000 × 0.05 = 2500
  //   margin_available (isolated) = 5000 - 2500 = 2500
  //   denom = 1 - 0.05 × 1 = 0.95
  //   term = 1 × (2500/1) / 0.95 = 2631.578947...
  //   liq = 50000 - 2631.578... ≈ 47368.42
  it("long isolated 10x：liq ≈ 47368.42（手算验证）", () => {
    const liq = calcLiquidationPrice({
      side: "long",
      entryPrice: "50000",
      absSize: "1",
      marginAvailable: "2500",
      maintenanceMarginRate: "0.05",
    });
    expect(liq.decimalPlaces(2).toFixed()).toBe("47368.42");
  });

  // short 同参：
  //   side = -1
  //   denom = 1 - 0.05 × -1 = 1.05
  //   term = -1 × (2500/1) / 1.05 = -2380.95...
  //   liq = 50000 - (-2380.95) ≈ 52380.95
  it("short isolated 10x：liq ≈ 52380.95（手算验证）", () => {
    const liq = calcLiquidationPrice({
      side: "short",
      entryPrice: "50000",
      absSize: "1",
      marginAvailable: "2500",
      maintenanceMarginRate: "0.05",
    });
    expect(liq.decimalPlaces(2).toFixed()).toBe("52380.95");
  });

  it("cross 形态：margin_available 来自 (accountValue - mm)，公式同步生效", () => {
    // long 1 BTC, entry=50000, cross margin: account=10000, mm=2500 → ma = 7500
    // denom = 0.95；term = 7500 / 0.95 = 7894.74...
    // liq = 50000 - 7894.74 = 42105.26
    const liq = calcLiquidationPrice({
      side: "long",
      entryPrice: "50000",
      absSize: "1",
      marginAvailable: "7500",
      maintenanceMarginRate: "0.05",
    });
    expect(liq.decimalPlaces(2).toFixed()).toBe("42105.26");
  });

  it("BTC 40x，MMR = 1.25%，long entry=70000，ma=875：liq ≈ 69113.92", () => {
    // mm_required = 70000 × 0.0125 = 875；IM at 40x = 1750；isolated ma = 1750 - 875 = 875
    // denom = 1 - 0.0125 = 0.9875；term = 875 / 0.9875 = 886.0759...
    // liq = 70000 - 886.08 ≈ 69113.92
    const liq = calcLiquidationPrice({
      side: "long",
      entryPrice: "70000",
      absSize: "1",
      marginAvailable: "875",
      maintenanceMarginRate: "0.0125",
    });
    expect(liq.decimalPlaces(2).toFixed()).toBe("69113.92");
  });

  it("absSize ≤ 0 守卫 → 0", () => {
    expect(
      calcLiquidationPrice({
        side: "long",
        entryPrice: "50000",
        absSize: "0",
        marginAvailable: "2500",
        maintenanceMarginRate: "0.05",
      }).toFixed(),
    ).toBe("0");
  });

  it("MMR = 0（极限）→ liq = price - side × ma/size", () => {
    // long: denom=1; term = ma/size = 2500；liq = 50000 - 2500 = 47500
    const liq = calcLiquidationPrice({
      side: "long",
      entryPrice: "50000",
      absSize: "1",
      marginAvailable: "2500",
      maintenanceMarginRate: "0",
    });
    expect(liq.toFixed()).toBe("47500");
  });

  it("MMR × side = 1 奇异点 → 0（保护除零）", () => {
    // long, mmr = 1 → denom = 0
    expect(
      calcLiquidationPrice({
        side: "long",
        entryPrice: "50000",
        absSize: "1",
        marginAvailable: "100",
        maintenanceMarginRate: "1",
      }).toFixed(),
    ).toBe("0");
  });

  it("负 marginAvailable（已穿仓估算）long → liq 高于 entry（已被清算）", () => {
    // long, ma = -100 → term = -100 / 0.95 = -105.26
    // liq = 50000 - (-105.26) = 50105.26 → 表示「当前价 ≤ 50105 即清算」，已穿仓
    const liq = calcLiquidationPrice({
      side: "long",
      entryPrice: "50000",
      absSize: "1",
      marginAvailable: "-100",
      maintenanceMarginRate: "0.05",
    });
    expect(liq.decimalPlaces(2).toFixed()).toBe("50105.26");
  });

  it("空串 / NaN 安全归 0", () => {
    const liq = calcLiquidationPrice({
      side: "long",
      entryPrice: "abc",
      absSize: "1",
      marginAvailable: "",
      maintenanceMarginRate: "0.05",
    });
    // price = 0, ma = 0; term = 0 ÷ 0.95 = 0；liq = 0
    expect(liq.toFixed()).toBe("0");
  });
});

describe("calcLiquidationDistance — |mark − liq| ÷ mark", () => {
  it("多仓强平价在 mark 下方：BTC mark 81726 / liq 73553.4 → 0.1", () => {
    expect(
      calcLiquidationDistance({ markPx: "81726.0", liquidationPx: "73553.4" })?.toFixed(),
    ).toBe("0.1");
  });

  it("空仓强平价在 mark 上方，取绝对值", () => {
    expect(calcLiquidationDistance({ markPx: "2000", liquidationPx: "2500" })?.toFixed()).toBe(
      "0.25",
    );
  });

  it("HL 未给强平价（null）→ undefined，不当 0", () => {
    expect(calcLiquidationDistance({ markPx: "2000", liquidationPx: null })).toBeUndefined();
    expect(calcLiquidationDistance({ markPx: "2000", liquidationPx: undefined })).toBeUndefined();
  });

  it("mark ≤ 0 不可算 → undefined", () => {
    expect(calcLiquidationDistance({ markPx: "0", liquidationPx: "100" })).toBeUndefined();
  });
});
