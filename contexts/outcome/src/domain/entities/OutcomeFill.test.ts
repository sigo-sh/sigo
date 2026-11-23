import { describe, expect, it } from "vitest";

import { OutcomeFill } from "./OutcomeFill";

function fill(overrides: Partial<ConstructorParameters<typeof OutcomeFill>[0]> = {}): OutcomeFill {
  return new OutcomeFill({
    oid: 1,
    tid: 2,
    coin: "#100",
    side: "sell",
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

describe("OutcomeFill", () => {
  it("用 BigNumber 派生成交价值、总费用与净 Closed PNL", () => {
    const value = fill();
    expect(value.tradeValue.toFixed()).toBe("0.02");
    expect(value.totalFee.toFixed()).toBe("0.003");
    expect(value.netClosedPnl.toFixed()).toBe("1.002");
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
