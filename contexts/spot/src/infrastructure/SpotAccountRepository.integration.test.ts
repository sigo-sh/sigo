import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import {
  decodeSpotLendingSupplyMetadata,
  SpotAccountState,
} from "../domain/account/SpotAccountState";
import { SpotAccountRepository } from "./SpotAccountRepository";

const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824" as never;

describe("SpotAccountRepository PM Published Language", () => {
  it("保留服务端 PM ratio、token ratio map 与标准 token balances", async () => {
    const spotClearinghouseState = vi.fn().mockResolvedValue({
      balances: [
        { coin: "USDC", token: 0, total: "10", hold: "0", entryNtl: "0" },
        { coin: "+1", total: "2", hold: "0", entryNtl: "1" },
      ],
      portfolioMarginRatio: "0.75",
      tokenToPortfolioBorrowRatio: [
        [0, "1.25"],
        [150, "0.5"],
      ],
    });
    const repository = new SpotAccountRepository({
      spotClearinghouseState,
    } as unknown as InfoClient);

    const account = new SpotAccountState(await repository.getSpotAccountState(ADDRESS), "testnet");

    expect(account.balances.map((balance) => balance.coin)).toEqual(["USDC"]);
    expect(account.portfolioMarginRatio?.toFixed()).toBe("0.75");
    expect(account.portfolioBorrowRatios.get(0)?.toFixed()).toBe("1.25");
    expect(account.portfolioBorrowRatios.get(150)?.toFixed()).toBe("0.5");
    expect(account.usdcToken).toBe(0);
  });

  it("发布 lending reserve 的 oracle price 与 LTV metadata", async () => {
    const allBorrowLendReserveStates = vi.fn().mockResolvedValue([
      [0, { oraclePx: "1", ltv: "0" }],
      [150, { oraclePx: "25.5", ltv: "0.65" }],
    ]);
    const repository = new SpotAccountRepository({
      allBorrowLendReserveStates,
    } as unknown as InfoClient);

    const supplies = decodeSpotLendingSupplyMetadata(await repository.getLendingSupplyMetadata());

    expect(
      supplies?.map((supply) => ({
        token: supply.token,
        oraclePx: supply.oraclePx.toFixed(),
        ltv: supply.ltv.toFixed(),
      })),
    ).toEqual([
      { token: 0, oraclePx: "1", ltv: "0" },
      { token: 150, oraclePx: "25.5", ltv: "0.65" },
    ]);
  });

  it("缺失 PM 服务端字段时发布 unavailable，而不是零值", async () => {
    const repository = new SpotAccountRepository({
      spotClearinghouseState: vi.fn().mockResolvedValue({
        balances: [{ coin: "USDC", token: 0, total: "10", hold: "0", entryNtl: "0" }],
      }),
    } as unknown as InfoClient);

    const account = new SpotAccountState(await repository.getSpotAccountState(ADDRESS), "testnet");

    expect(account.portfolioMarginRatio).toBeUndefined();
    expect(account.portfolioBorrowRatios.size).toBe(0);
    expect(account.usdcToken).toBe(0);
  });
});
