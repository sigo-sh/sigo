import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";
import { CLOSE_POSITION_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { buildReverseVars, estimateReverse } from "./reverseOpen";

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

function position(signedSize: string, coin = "BTC"): Position {
  return new Position({
    coin,
    signedSize,
    entryPrice: "50000",
    leverage: 10,
    marginMode: "cross",
  });
}

describe("buildReverseVars — 反向开仓单派生", () => {
  it("long 反向：sell、size=2×持仓量、市价、reduceOnly=false、滑点固定 8%、mid 透传", () => {
    const vars = buildReverseVars({ position: position("2"), market: btcMarket(), mid: "50000" });
    expect(vars).toEqual({
      kind: "market",
      market: expect.any(PerpMarket),
      side: "sell",
      size: "4",
      slippageBps: CLOSE_POSITION_MAX_SLIPPAGE_BPS,
      mid: "50000",
      reduceOnly: false,
    });
  });

  it("short 反向：buy、size=2×持仓量", () => {
    const vars = buildReverseVars({
      position: position("-1.5"),
      market: btcMarket(),
      mid: "50000",
    });
    expect(vars?.side).toBe("buy");
    expect(vars?.size).toBe("3");
  });

  it("ETH 0.9397 持仓按 market szDecimals 产出真实提交量 1.8794", () => {
    const market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });

    const long = buildReverseVars({ position: position("0.9397", "ETH"), market, mid: "1880" });
    const short = buildReverseVars({ position: position("-0.9397", "ETH"), market, mid: "1880" });

    expect(long?.side).toBe("sell");
    expect(long?.size).toBe("1.8794");
    expect(short?.side).toBe("buy");
    expect(short?.size).toBe("1.8794");
  });

  it("flat 持仓 → null", () => {
    expect(
      buildReverseVars({ position: position("0"), market: btcMarket(), mid: "50000" }),
    ).toBeNull();
  });

  it("mid 非法/空 → null", () => {
    expect(buildReverseVars({ position: position("2"), market: btcMarket(), mid: "" })).toBeNull();
  });
});

describe("estimateReverse — 反手确认摘要（实际下单量 + 反手后强平价）", () => {
  const market = new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
  const crossPosition = (signedSize: string) =>
    new Position({
      coin: "ETH",
      signedSize,
      entryPrice: "1880",
      leverage: 20,
      marginMode: "cross",
      liquidationPrice: "999",
    });
  const account = (position: Position) =>
    new AccountSummary({
      address: asAddress("0x1111111111111111111111111111111111111111"),
      accountValue: "13.28",
      totalMarginUsed: "9.4",
      withdrawable: "0",
      positions: [position],
      crossAccountValue: "13.28",
      maintenanceMarginUsed: "3.76",
    });
  const book = { bids: [{ px: "1880", sz: "1000" }], asks: [{ px: "1880", sz: "1000" }] };

  it("short 反手：下单量 = 2× 仓位，强平价按翻转后的 long 净持仓求解（不是原仓强平价）", () => {
    const position = crossPosition("-0.9397");
    const estimate = estimateReverse({
      plan: { position, market, mid: "1880" },
      account: account(position),
      accountMode: "dexAbstraction",
      markPrice: "1880",
      midPrice: "1880",
      book,
    });

    expect(estimate?.orderSize).toBe("1.8794");
    expect(estimate?.liquidationPrice?.decimalPlaces(2).toFixed()).toBe("1822.45");
  });

  it("缺盘口：下单量照给，强平价为 null（UI 印 N/A）", () => {
    const position = crossPosition("0.9397");
    const estimate = estimateReverse({
      plan: { position, market, mid: "1880" },
      account: account(position),
      accountMode: "dexAbstraction",
      markPrice: "1880",
      midPrice: "1880",
    });

    expect(estimate?.orderSize).toBe("1.8794");
    expect(estimate?.liquidationPrice).toBeNull();
  });

  it("账户 / 账户模式 / mark 未到：强平价为 null，不拿零抵押硬算", () => {
    const position = crossPosition("0.9397");
    const estimate = estimateReverse({ plan: { position, market, mid: "1880" }, book });

    expect(estimate?.orderSize).toBe("1.8794");
    expect(estimate?.liquidationPrice).toBeNull();
  });

  it("反手单不成立（flat / mid 非法）→ null", () => {
    expect(
      estimateReverse({ plan: { position: crossPosition("0"), market, mid: "1880" } }),
    ).toBeNull();
    expect(estimateReverse({ plan: { position: crossPosition("1"), market, mid: "" } })).toBeNull();
  });
});
