import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { OutcomeAccountRepository } from "./OutcomeAccountRepository";

const ADDRESS = "0x1111111111111111111111111111111111111111";

function order(coin: string) {
  return {
    oid: coin.length,
    coin,
    side: "B" as const,
    limitPx: "0.5",
    sz: "2",
    origSz: "3",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPx: "0",
    tif: "Gtc" as const,
    isPositionTpsl: false,
  };
}

function fill(coin: string) {
  return {
    oid: 1,
    tid: coin.length,
    coin,
    side: "A" as const,
    px: "0.4",
    sz: "3",
    time: 2,
    crossed: true,
    dir: "Sell",
    fee: "0",
    feeToken: "USDC",
    closedPnl: "0",
    hash: "0xabc",
  };
}

describe("OutcomeAccountRepository account activity", () => {
  it("从真实 +<tokenId> balance coin 归一化 outcome token 与 entry notional", async () => {
    const spotClearinghouseState = vi.fn().mockResolvedValue({
      balances: [
        { coin: "USDC", token: 0, total: "100", hold: "1", entryNtl: "0" },
        { coin: "+144330", total: "20", hold: "2", entryNtl: "8" },
      ],
    });
    const repository = new OutcomeAccountRepository({
      spotClearinghouseState,
    } as unknown as InfoClient);

    await expect(repository.getBalances(ADDRESS)).resolves.toEqual([
      { coin: "USDC", token: 0, total: "100", hold: "1", entryNotional: "0" },
      { coin: "+144330", token: 144330, total: "20", hold: "2", entryNotional: "8" },
    ]);
  });

  it("只发布 outcome open orders 与 order history", async () => {
    const frontendOpenOrders = vi
      .fn()
      .mockResolvedValue([order("ETH"), order("@1"), order("#100")]);
    const historicalOrders = vi.fn().mockResolvedValue([
      { order: order("ETH"), status: "filled", statusTimestamp: 3 },
      { order: order("#100"), status: "open", statusTimestamp: 4 },
    ]);
    const repository = new OutcomeAccountRepository({
      frontendOpenOrders,
      historicalOrders,
    } as unknown as InfoClient);

    await expect(repository.getOpenOrders(ADDRESS)).resolves.toEqual([
      expect.objectContaining({ coin: "#100", side: "buy" }),
    ]);
    await expect(repository.getHistoricalOrders(ADDRESS)).resolves.toEqual([
      expect.objectContaining({ coin: "#100", status: "open" }),
    ]);
  });

  it("把 aggregateByTime 交给 HL，并发布 outcome maker/taker fill", async () => {
    const userFills = vi.fn().mockResolvedValue([fill("ETH"), fill("@1"), fill("#100")]);
    const repository = new OutcomeAccountRepository({ userFills } as unknown as InfoClient);

    const result = await repository.getUserFills(ADDRESS, true);

    expect(userFills).toHaveBeenCalledWith({ user: ADDRESS, aggregateByTime: true });
    expect(result).toEqual([
      expect.objectContaining({ coin: "#100", side: "sell", role: "taker" }),
    ]);
  });
});
