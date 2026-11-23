import { describe, expect, it } from "vitest";

import type { UserFill, UserFunding } from "../entities/AccountDto";
import { summarizeTradesByCoin, totalTradeSummary } from "./tradeHistorySummary";

function fill(overrides: Partial<UserFill>): UserFill {
  return {
    oid: 1,
    tid: 1,
    coin: "BTC",
    side: "buy",
    px: "100",
    sz: "1",
    timestamp: 0,
    fee: "0",
    closedPnl: "0",
    hash: "0x0",
    ...overrides,
  };
}

function funding(coin: string, usdc: string): UserFunding {
  return { time: 0, coin, usdc, szi: "1", fundingRate: "0.0000125" };
}

describe("summarizeTradesByCoin", () => {
  it("按币聚合成交额 / 已实现 / 手续费 / 资金费，净盈亏 = 已实现 − 手续费 + 资金费", () => {
    const rows = summarizeTradesByCoin(
      [
        fill({ coin: "BTC", side: "buy", px: "80000.5", sz: "0.01", fee: "0.28", closedPnl: "0" }),
        fill({
          coin: "BTC",
          side: "sell",
          px: "81000",
          sz: "0.01",
          fee: "0.29",
          closedPnl: "9.995",
        }),
        fill({
          coin: "ETH",
          side: "sell",
          px: "2400.1",
          sz: "0.5",
          fee: "-0.01",
          closedPnl: "-3.2",
        }),
      ],
      [funding("BTC", "-0.12"), funding("BTC", "0.02"), funding("SOL", "0.5")],
    );

    expect(rows.map((row) => row.coin)).toEqual(["BTC", "ETH", "SOL"]);
    const [btc, eth, sol] = rows;
    expect(btc?.fillCount).toBe(2);
    expect(btc?.buyCount).toBe(1);
    expect(btc?.sellCount).toBe(1);
    expect(btc?.volume.toFixed()).toBe("1610.005");
    expect(btc?.realizedPnl.toFixed()).toBe("9.995");
    expect(btc?.fees.toFixed()).toBe("0.57");
    expect(btc?.funding.toFixed()).toBe("-0.1");
    expect(btc?.netPnl.toFixed()).toBe("9.325");
    expect(eth?.netPnl.toFixed()).toBe("-3.19");
    // 只有资金费、没有成交的币也出一行。
    expect(sol?.fillCount).toBe(0);
    expect(sol?.netPnl.toFixed()).toBe("0.5");

    const total = totalTradeSummary(rows);
    expect(total.fillCount).toBe(3);
    expect(total.volume.toFixed()).toBe("2810.055");
    expect(total.netPnl.toFixed()).toBe("6.635");
  });

  it("空输入 → 空列表、合计全 0", () => {
    expect(summarizeTradesByCoin([], [])).toEqual([]);
    expect(totalTradeSummary([]).netPnl.toFixed()).toBe("0");
  });
});
