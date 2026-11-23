import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { buildLimitCloseVars } from "./limitClose";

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

describe("buildLimitCloseVars — 限价平仓单派生", () => {
  it("long 全平：反向 sell、reduceOnly、GTC 限价、size=持仓量、价格对齐 tick", () => {
    const vars = buildLimitCloseVars({
      position: position("2"),
      market: btcMarket(),
      pct: 100,
      price: "55000",
    });
    expect(vars).toEqual({
      kind: "limit",
      market: expect.any(PerpMarket),
      side: "sell",
      size: "2",
      price: "55000",
      tif: "Gtc",
      reduceOnly: true,
    });
  });

  it("short 全平：反向 buy", () => {
    const vars = buildLimitCloseVars({
      position: position("-2"),
      market: btcMarket(),
      pct: 100,
      price: "45000",
    });
    expect(vars?.side).toBe("buy");
  });

  it("部分平仓 pct=50：size = 持仓量 × 0.5", () => {
    const vars = buildLimitCloseVars({
      position: position("3"),
      market: btcMarket(),
      pct: 50,
      price: "55000",
    });
    expect(vars?.size).toBe("1.5");
  });

  it("selected size 直接进入 payload，不按整数 percentage 反算", () => {
    const vars = buildLimitCloseVars({
      position: position("0.5929"),
      market: btcMarket(),
      size: "0.01",
      price: "55000",
    });
    expect(vars?.size).toBe("0.01");
  });

  // 规整方向随**平仓方向**（ADR-0134 决策 1）：平多是 sell → 向上取，卖不比意图便宜；
  // 平空是 buy → 向下取，买不比意图贵。改造前两向都无条件 FLOOR，平多会少收（SIGLA-744）。
  it("平多（sell）价格向上取到最近合法 tick", () => {
    const vars = buildLimitCloseVars({
      position: position("1"),
      market: btcMarket(),
      pct: 100,
      price: "55123.456",
    });
    // BTC 限价 5 位有效数字；sell → ceil ⇒ 55124
    expect(vars?.kind).toBe("limit");
    if (vars?.kind !== "limit") throw new Error("Expected limit close vars");
    expect(vars.side).toBe("sell");
    expect(vars.price).toBe("55124");
  });

  it("平空（buy）价格向下取到最近合法 tick", () => {
    const vars = buildLimitCloseVars({
      position: position("-1"),
      market: btcMarket(),
      pct: 100,
      price: "55123.456",
    });
    expect(vars?.kind).toBe("limit");
    if (vars?.kind !== "limit") throw new Error("Expected limit close vars");
    expect(vars.side).toBe("buy");
    expect(vars.price).toBe("55123");
  });

  it("flat 持仓 → null", () => {
    expect(
      buildLimitCloseVars({
        position: position("0"),
        market: btcMarket(),
        pct: 100,
        price: "55000",
      }),
    ).toBeNull();
  });

  it("价格非正/空 → null", () => {
    expect(
      buildLimitCloseVars({ position: position("2"), market: btcMarket(), pct: 100, price: "" }),
    ).toBeNull();
    expect(
      buildLimitCloseVars({ position: position("2"), market: btcMarket(), pct: 100, price: "0" }),
    ).toBeNull();
  });
});
