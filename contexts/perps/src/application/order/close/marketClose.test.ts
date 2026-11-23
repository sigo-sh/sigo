import { describe, expect, it } from "vitest";

import { CLOSE_POSITION_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position, type MarginMode } from "../../../domain/entities/Position";
import { buildMarketCloseVars } from "./marketClose";

/**
 * marketClose — 市价平仓单参数派生 + 预计盈亏缩放（纯函数）。
 *
 * 平仓 = 反方向 reduceOnly IOC 市价单（mid×(1±slippage)，见 marketOrder）。
 * 滑点固定 8%（官方「Adjust Max Slippage」弹窗：Closing positions will use max slippage of 8%），不吃用户设置。
 */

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

function position(signedSize: string, marginMode: MarginMode = "cross"): Position {
  return new Position({
    coin: "BTC",
    signedSize,
    entryPrice: "50000",
    leverage: 10,
    marginMode,
  });
}

describe("buildMarketCloseVars — 市价平仓单派生", () => {
  it("long 全平：反向 sell、reduceOnly、市价、size=持仓量、滑点固定 8%、mid 透传", () => {
    const vars = buildMarketCloseVars({
      position: position("2"),
      market: btcMarket(),
      pct: 100,
      mid: "50000",
    });

    expect(vars).toEqual({
      kind: "market",
      market: expect.any(PerpMarket),
      side: "sell",
      size: "2",
      slippageBps: CLOSE_POSITION_MAX_SLIPPAGE_BPS,
      mid: "50000",
      reduceOnly: true,
    });
    expect(CLOSE_POSITION_MAX_SLIPPAGE_BPS).toBe(800);
  });

  it("short 全平：反向 buy", () => {
    const vars = buildMarketCloseVars({
      position: position("-2"),
      market: btcMarket(),
      pct: 100,
      mid: "50000",
    });
    expect(vars?.side).toBe("buy");
    expect(vars?.size).toBe("2");
  });

  it("部分平仓 pct=50：size = 持仓量 × 0.5", () => {
    const vars = buildMarketCloseVars({
      position: position("3"),
      market: btcMarket(),
      pct: 50,
      mid: "50000",
    });
    expect(vars?.size).toBe("1.5");
  });

  it("selected size 直接进入 payload，不按整数 percentage 反算", () => {
    const vars = buildMarketCloseVars({
      position: position("0.5929"),
      market: btcMarket(),
      size: "0.01",
      mid: "50000",
    });
    expect(vars?.size).toBe("0.01");
  });

  it("selected size 超过持仓时收敛为全平，不产生反向开仓数量", () => {
    const vars = buildMarketCloseVars({
      position: position("0.5929"),
      market: btcMarket(),
      size: "1",
      mid: "50000",
    });
    expect(vars?.size).toBe("0.592");
  });

  it("size 按 szDecimals 截断（BigNumber，无浮点漂移）", () => {
    const vars = buildMarketCloseVars({
      position: position("1"),
      market: btcMarket(),
      pct: 33,
      mid: "50000",
    });
    // 1 × 33 / 100 = 0.33，szDecimals=3 → "0.33"
    expect(vars?.size).toBe("0.33");
  });

  it("flat 持仓 → null（无可平）", () => {
    expect(
      buildMarketCloseVars({
        position: position("0"),
        market: btcMarket(),
        pct: 100,
        mid: "50000",
      }),
    ).toBeNull();
  });

  it("sub-lot 持仓（lot 对齐后归 0）→ null（不抛 RangeError）", () => {
    // szDecimals=3 → lot 0.001；0.0001 对齐后归 0 = 无可平量
    expect(
      buildMarketCloseVars({
        position: position("0.0001"),
        market: btcMarket(),
        pct: 100,
        mid: "50000",
      }),
    ).toBeNull();
  });

  it("pct ≤ 0 → null（无可平）", () => {
    expect(
      buildMarketCloseVars({ position: position("2"), market: btcMarket(), pct: 0, mid: "50000" }),
    ).toBeNull();
  });

  it("mid 缺失/非法 → null（市价无法定价）", () => {
    expect(
      buildMarketCloseVars({ position: position("2"), market: btcMarket(), pct: 100, mid: "" }),
    ).toBeNull();
  });

  it("pct > 100 收敛为全平（size = 持仓量）", () => {
    const vars = buildMarketCloseVars({
      position: position("2"),
      market: btcMarket(),
      pct: 150,
      mid: "50000",
    });
    expect(vars?.size).toBe("2");
  });
});
