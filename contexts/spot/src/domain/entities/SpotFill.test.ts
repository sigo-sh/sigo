import { describe, expect, it } from "vitest";

import { SpotFill } from "./SpotFill";

function fill(overrides: Partial<ConstructorParameters<typeof SpotFill>[0]> = {}): SpotFill {
  return new SpotFill({
    oid: 1,
    tid: 2,
    coin: "@1",
    side: "buy",
    price: "0.1",
    size: "0.2",
    timestamp: 3,
    crossed: false,
    fee: "0.003",
    feeToken: "USDC",
    builderFee: "0.001",
    closedPnl: "1.005",
    hash: "0x1",
    ...overrides,
  });
}

describe("SpotFill", () => {
  it("用 BigNumber 派生成交价值、总费用与净 Closed PNL", () => {
    const value = fill();
    expect(value.tradeValue.toFixed()).toBe("0.02");
    expect(value.totalFee.toFixed()).toBe("0.003");
    expect(value.netClosedPnl("USDC").toFixed()).toBe("1.002");
  });

  it("fee 以 base 计价（买单）：Closed PNL 按成交价折 quote 再扣（SIGLA-1242 PURR 样本）", () => {
    const value = fill({
      price: "4.6252",
      size: "3",
      fee: "0.0021",
      feeToken: "PURR",
      closedPnl: "0",
    });
    expect(value.isFeeInQuote("USDC")).toBe(false);
    expect(value.feeInQuote("USDC").toFixed(7)).toBe("0.0097129");
    expect(value.netClosedPnl("USDC").toFixed(4)).toBe("-0.0097");
  });

  it("HYPE 样本：高价 base 不再被当 USDC 数量扣", () => {
    const value = fill({ price: "69.913", fee: "0.0007", feeToken: "HYPE", closedPnl: "0" });
    expect(value.netClosedPnl("USDC").toFixed(4)).toBe("-0.0489");
  });

  it("fee 以 quote 计价（卖单）：回归锚，Closed PNL = closedPnl − fee", () => {
    const value = fill({ side: "sell", fee: "0.011771", feeToken: "USDC", closedPnl: "0.23625" });
    expect(value.netClosedPnl("USDC").toFixed()).toBe("0.224479");
  });

  it("crossed 归一化为 maker/taker role", () => {
    expect(fill().role).toBe("maker");
    expect(fill({ crossed: true }).role).toBe("taker");
  });

  it("hasRealizedPnl 按 closedPnl 是否为 0 判定平仓方向（SIGLA-831）", () => {
    expect(fill({ closedPnl: "0" }).hasRealizedPnl).toBe(false);
    expect(fill({ closedPnl: "1.005" }).hasRealizedPnl).toBe(true);
  });

  it("hasExplorerLink 挡全 0 占位 hash（TWAP 子单）", () => {
    expect(fill({ hash: "0x1" }).hasExplorerLink).toBe(true);
    expect(
      fill({ hash: "0x0000000000000000000000000000000000000000000000000000000000000000" })
        .hasExplorerLink,
    ).toBe(false);
  });
});
