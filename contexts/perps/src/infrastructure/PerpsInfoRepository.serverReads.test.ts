import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

const USER = ("0x" + "1".repeat(40)) as Address;

const CLEARINGHOUSE_STATE = {
  marginSummary: { accountValue: "100.25", totalNtlPos: "80.5", totalMarginUsed: "18.5" },
  crossMarginSummary: { accountValue: "90", totalNtlPos: "70", totalMarginUsed: "8" },
  crossMaintenanceMarginUsed: "4.5",
  withdrawable: "200",
  assetPositions: [
    {
      type: "oneWay",
      position: {
        coin: "BTC",
        szi: "0.00085",
        leverage: { type: "cross", value: 10 },
        entryPx: "80255.0",
        unrealizedPnl: "1.25",
        liquidationPx: "73553.4",
        marginUsed: "8",
        cumFunding: { allTime: "0.01", sinceOpen: "0.01", sinceChange: "0.01" },
      },
    },
    {
      type: "oneWay",
      position: {
        coin: "ETH",
        szi: "-0.0046",
        leverage: { type: "isolated", value: 1, rawUsd: "21.5" },
        entryPx: "2353.0",
        unrealizedPnl: "-0.25",
        liquidationPx: null,
        marginUsed: "10.5",
        cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
      },
    },
  ],
};

describe("PerpsInfoRepository.getMainDexAccount", () => {
  it("同一次 clearinghouseState + spotClearinghouseState 读出持仓摘要与主 DEX 风险切片", async () => {
    const clearinghouseState = vi.fn().mockResolvedValue(CLEARINGHOUSE_STATE);
    const spotClearinghouseState = vi.fn().mockResolvedValue({
      balances: [{ coin: "USDC", token: 0, hold: "0", total: "25", entryNtl: "0" }],
    });
    const repository = new PerpsInfoRepository({
      clearinghouseState,
      spotClearinghouseState,
    } as unknown as InfoClient);

    const { summary, risk } = await repository.getMainDexAccount(USER);

    expect(clearinghouseState).toHaveBeenCalledTimes(1);
    expect(spotClearinghouseState).toHaveBeenCalledTimes(1);
    expect(summary.positions.map((p) => [p.coin, p.liquidationPrice?.toFixed() ?? null])).toEqual([
      ["BTC", "73553.4"],
      ["ETH", null],
    ]);
    expect(risk).toMatchObject({ dex: "", collateralToken: 0 });
    expect(risk.crossMaintenanceMargin.toFixed()).toBe("4.5");
    expect(risk.crossMarginSummary.accountValue.toFixed()).toBe("90");
    expect(risk.isolatedMargin.toFixed()).toBe("10.5");
  });
});

describe("PerpsInfoRepository.getCandleSnapshot", () => {
  it("透传 coin / interval / 时间窗，解码为 kernel Candle", async () => {
    const candleSnapshot = vi
      .fn()
      .mockResolvedValue([
        { t: 1, T: 60_000, s: "BTC", i: "1m", o: "1", c: "2", h: "3", l: "0.5", v: "10", n: 4 },
      ]);
    const repository = new PerpsInfoRepository({ candleSnapshot } as unknown as InfoClient);

    const candles = await repository.getCandleSnapshot({
      coin: "BTC",
      interval: "1m",
      startTime: 0,
      endTime: 60_000,
    });

    expect(candleSnapshot).toHaveBeenCalledWith(
      { coin: "BTC", interval: "1m", startTime: 0, endTime: 60_000 },
      undefined,
    );
    expect(candles).toEqual([
      { t: 1, T: 60_000, s: "BTC", i: "1m", o: "1", c: "2", h: "3", l: "0.5", v: "10", n: 4 },
    ]);
  });
});
