import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { buildTrailingStopCloseVars } from "./trailingStopClose";

function btcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function position(signedSize: string): Position {
  return new Position({
    coin: "BTC",
    signedSize,
    entryPrice: "50000",
    leverage: 10,
    marginMode: "cross",
  });
}

const percentPlan = {
  market: btcMarket(),
  retracement: "20",
  retracementUnit: "percent" as const,
  activationPrice: null,
};

describe("buildTrailingStopCloseVars — 持仓行 Trailing 平仓单派生", () => {
  it("long 全平：方向取反为 sell、reduceOnly 强制 true、百分比档落 percent 支", () => {
    const vars = buildTrailingStopCloseVars({ ...percentPlan, position: position("2"), pct: 100 });
    expect(vars).toEqual({
      kind: "trailingStop",
      market: expect.any(PerpMarket),
      side: "sell",
      size: "2",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
      reduceOnly: true,
    });
  });

  it("short 全平：方向取反为 buy（实测 SOL -0.1 上点 Trailing 发的是 isBuy:true）", () => {
    const vars = buildTrailingStopCloseVars({
      ...percentPlan,
      position: position("-0.1"),
      pct: 100,
    });
    expect(vars?.side).toBe("buy");
    expect(vars?.reduceOnly).toBe(true);
  });

  it("USDC 档回撤落 absolute 支（→ wire 的 retracement.px）", () => {
    const vars = buildTrailingStopCloseVars({
      ...percentPlan,
      retracement: "300",
      retracementUnit: "absolute",
      position: position("2"),
      pct: 100,
    });
    expect(vars?.kind).toBe("trailingStop");
    if (vars?.kind !== "trailingStop") throw new Error("Expected trailing stop vars");
    expect(vars.retracement).toEqual({ kind: "absolute", priceDelta: "300" });
  });

  it("合法激活价原样带出（经 formatPrice 幂等对齐 HL tick）", () => {
    const vars = buildTrailingStopCloseVars({
      ...percentPlan,
      activationPrice: "55000",
      position: position("2"),
      pct: 100,
    });
    if (vars?.kind !== "trailingStop") throw new Error("Expected trailing stop vars");
    expect(vars.activationPrice).toBe("55000");
  });

  it("Size 上限夹到当前可平持仓：输入 999 → 全平量", () => {
    const vars = buildTrailingStopCloseVars({
      ...percentPlan,
      position: position("0.5"),
      size: "999",
    });
    expect(vars?.size).toBe("0.5");
  });

  it("部分平仓 pct=50：size = 持仓量 × 0.5", () => {
    const vars = buildTrailingStopCloseVars({ ...percentPlan, position: position("3"), pct: 50 });
    expect(vars?.size).toBe("1.5");
  });

  it("flat 持仓 / 空回撤 / 非正回撤 / NaN 回撤 / 超 4 位小数百分比 / 非正数量 → null", () => {
    expect(
      buildTrailingStopCloseVars({ ...percentPlan, position: position("0"), pct: 100 }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({
        ...percentPlan,
        retracement: "",
        position: position("2"),
        pct: 100,
      }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({
        ...percentPlan,
        retracement: "0",
        position: position("2"),
        pct: 100,
      }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({
        ...percentPlan,
        retracement: "abc",
        position: position("2"),
        pct: 100,
      }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({
        ...percentPlan,
        retracement: "20.00001",
        position: position("2"),
        pct: 100,
      }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({ ...percentPlan, position: position("2"), size: "0" }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({ ...percentPlan, position: position("2"), size: "abc" }),
    ).toBeNull();
  });

  it("sub-lot 数量 → null 而不是让 formatSize 抛 RangeError（同 buildMarketCloseVars 的 lot 闸）", () => {
    // BTC szDecimals=3 ⇒ 0.0004 截断到 0 lot；裸 `sizeBN.lte(0)` 放行会让紧接的 formatSize 抛。
    expect(() =>
      buildTrailingStopCloseVars({ ...percentPlan, position: position("2"), size: "0.0004" }),
    ).not.toThrow();
    expect(
      buildTrailingStopCloseVars({ ...percentPlan, position: position("2"), size: "0.0004" }),
    ).toBeNull();
  });

  it("勾了激活价却填 0 / 负数 / NaN → null（isValidPriceTick 对整数恒真，挡不住）", () => {
    for (const bad of ["0", "-5", "abc"]) {
      expect(
        buildTrailingStopCloseVars({
          ...percentPlan,
          activationPrice: bad,
          position: position("2"),
          pct: 100,
        }),
      ).toBeNull();
    }
  });

  it("勾了激活价却填了越 tick 精度的价 → null（不静默丢弃激活价）", () => {
    expect(
      buildTrailingStopCloseVars({
        ...percentPlan,
        activationPrice: "50000.123456789",
        position: position("2"),
        pct: 100,
      }),
    ).toBeNull();
    expect(
      buildTrailingStopCloseVars({
        ...percentPlan,
        activationPrice: "",
        position: position("2"),
        pct: 100,
      }),
    ).toBeNull();
  });
});
