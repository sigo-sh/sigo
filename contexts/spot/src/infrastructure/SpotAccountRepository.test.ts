import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { SpotAccountRepository } from "./SpotAccountRepository";

const ADDRESS = "0x1111111111111111111111111111111111111111" as const;

describe("SpotAccountRepository", () => {
  // 读 `spotClearinghouseState`（与 WS `spotState` 同口径）；本例断言 mapper 不收敛精度、原样透传上游字符串。
  it("从 HTTP spotClearinghouseState 原样保留余额的完整十进制字符串", async () => {
    const spotClearinghouseState = vi.fn().mockResolvedValue({
      balances: [
        {
          coin: "HYPE",
          token: 1105,
          total: "2.66741599",
          hold: "0.00000001",
          entryNtl: "0",
        },
      ],
    });
    const repo = new SpotAccountRepository({ spotClearinghouseState } as unknown as InfoClient);

    await expect(repo.getSpotAccountState(ADDRESS)).resolves.toEqual({
      balances: [
        {
          coin: "HYPE",
          token: 1105,
          total: "2.66741599",
          hold: "0.00000001",
          entryNtl: "0",
        },
      ],
      tokenToPortfolioBorrowRatio: [],
    });
    expect(spotClearinghouseState).toHaveBeenCalledWith({ user: ADDRESS });
  });

  it("把 borrowLendUserState 按 token index 映射为 account-scoped supply、borrow 与 health factor", async () => {
    const borrowLendUserState = vi.fn().mockResolvedValue({
      tokenToState: [
        [
          0,
          {
            borrow: { basis: "0", value: "0" },
            supply: { basis: "10", value: "10.00569891" },
          },
        ],
        [
          150,
          {
            borrow: { basis: "0", value: "0" },
            supply: { basis: "0.1", value: "0.1001" },
          },
        ],
      ],
      health: "healthy",
      healthFactor: "1.2345",
    });
    const repo = new SpotAccountRepository({ borrowLendUserState } as unknown as InfoClient);

    await expect(repo.getLendingAccountState(ADDRESS)).resolves.toEqual({
      supplies: [
        { token: 0, supplyValue: "10.00569891" },
        { token: 150, supplyValue: "0.1001" },
      ],
      borrows: [
        { token: 0, basis: "0", value: "0" },
        { token: 150, basis: "0", value: "0" },
      ],
      healthFactor: "1.2345",
    });
    expect(borrowLendUserState).toHaveBeenCalledWith({ user: ADDRESS });
  });
});
