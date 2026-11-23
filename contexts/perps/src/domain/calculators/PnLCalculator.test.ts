import { describe, expect, it } from "vitest";

import { defineEvidenceMetadata } from "@sigla/test-evidence/vitest";

import {
  calcRealizedPnLFromReducingFill,
  calcReturnOnEquity,
  calcUnrealizedPnL,
} from "./PnLCalculator";

describe("PnLCalculator — calcUnrealizedPnL（4 个方向 + edge）", () => {
  it(
    "long, mark > entry → +",
    {
      meta: defineEvidenceMetadata({
        capabilityId: "perps.position.pnl",
        evidenceKind: "kernel",
        scenarioIds: ["long-profit"],
        platform: "core",
        layer: "unit",
      }),
    },
    () => {
      // 0.1 BTC × (55000 - 50000) = +500
      const pnl = calcUnrealizedPnL({
        signedSize: "0.1",
        entryPrice: "50000",
        markPrice: "55000",
      });
      expect(pnl.toFixed()).toBe("500");
    },
  );

  it("long, mark < entry → -", () => {
    const pnl = calcUnrealizedPnL({ signedSize: "0.1", entryPrice: "50000", markPrice: "45000" });
    expect(pnl.toFixed()).toBe("-500");
  });

  it("short, mark < entry → +", () => {
    // -0.1 × (45000 - 50000) = -0.1 × -5000 = +500
    const pnl = calcUnrealizedPnL({
      signedSize: "-0.1",
      entryPrice: "50000",
      markPrice: "45000",
    });
    expect(pnl.toFixed()).toBe("500");
  });

  it("short, mark > entry → -", () => {
    const pnl = calcUnrealizedPnL({
      signedSize: "-0.1",
      entryPrice: "50000",
      markPrice: "55000",
    });
    expect(pnl.toFixed()).toBe("-500");
  });

  it("size = 0 / flat → 0", () => {
    expect(
      calcUnrealizedPnL({ signedSize: "0", entryPrice: "100", markPrice: "200" }).toFixed(),
    ).toBe("0");
  });

  it("空串 / NaN 安全归 0", () => {
    expect(
      calcUnrealizedPnL({ signedSize: "abc", entryPrice: "", markPrice: "200" }).toFixed(),
    ).toBe("0");
  });

  it("BigNumber 精度：0.1 × 2311 不丢", () => {
    // 0.1 × (2311 - 0) = 231.1
    const pnl = calcUnrealizedPnL({ signedSize: "0.1", entryPrice: "0", markPrice: "2311" });
    expect(pnl.toFixed()).toBe("231.1");
  });
});

describe("PnLCalculator — calcReturnOnEquity", () => {
  it("10x 杠杆 IM=500 + PnL=250 → ROE = 0.5（50%）", () => {
    expect(calcReturnOnEquity({ unrealizedPnL: "250", initialMargin: "500" }).toFixed()).toBe(
      "0.5",
    );
  });

  it("负 PnL → 负 ROE", () => {
    expect(calcReturnOnEquity({ unrealizedPnL: "-100", initialMargin: "200" }).toFixed()).toBe(
      "-0.5",
    );
  });

  it("im = 0 守卫 → 0", () => {
    expect(calcReturnOnEquity({ unrealizedPnL: "100", initialMargin: "0" }).toFixed()).toBe("0");
  });

  it("im < 0 守卫 → 0", () => {
    expect(calcReturnOnEquity({ unrealizedPnL: "100", initialMargin: "-50" }).toFixed()).toBe("0");
  });
});

describe("PnLCalculator — calcRealizedPnLFromReducingFill", () => {
  it("平多头（sell 减 long），fillPx 高于 entry → 赚", () => {
    // sell 0.1 @ 55000，entry 50000 → (55000 - 50000) × 0.1 = +500
    const pnl = calcRealizedPnLFromReducingFill({
      side: "sell",
      fillPrice: "55000",
      fillSize: "0.1",
      entryPrice: "50000",
    });
    expect(pnl.toFixed()).toBe("500");
  });

  it("平多头 fillPx 低于 entry → 亏", () => {
    const pnl = calcRealizedPnLFromReducingFill({
      side: "sell",
      fillPrice: "45000",
      fillSize: "0.1",
      entryPrice: "50000",
    });
    expect(pnl.toFixed()).toBe("-500");
  });

  it("平空头（buy 减 short），fillPx 低于 entry → 赚", () => {
    // buy 0.1 @ 45000，entry 50000 → (50000 - 45000) × 0.1 = +500
    const pnl = calcRealizedPnLFromReducingFill({
      side: "buy",
      fillPrice: "45000",
      fillSize: "0.1",
      entryPrice: "50000",
    });
    expect(pnl.toFixed()).toBe("500");
  });

  it("平空头 fillPx 高于 entry → 亏", () => {
    const pnl = calcRealizedPnLFromReducingFill({
      side: "buy",
      fillPrice: "55000",
      fillSize: "0.1",
      entryPrice: "50000",
    });
    expect(pnl.toFixed()).toBe("-500");
  });

  it("isReducing = false → 0", () => {
    const pnl = calcRealizedPnLFromReducingFill({
      side: "buy",
      fillPrice: "45000",
      fillSize: "0.1",
      entryPrice: "50000",
      isReducing: false,
    });
    expect(pnl.toFixed()).toBe("0");
  });

  it("fillSize 取绝对值", () => {
    const pnl = calcRealizedPnLFromReducingFill({
      side: "sell",
      fillPrice: "55000",
      fillSize: "-0.1",
      entryPrice: "50000",
    });
    expect(pnl.toFixed()).toBe("500");
  });
});
