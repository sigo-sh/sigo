import type { InfoClient } from "@nktkas/hyperliquid";

import { LendingRepository } from "./LendingRepository";

const ADDRESS = "0x1111111111111111111111111111111111111111";

describe("LendingRepository", () => {
  it("解码官方 all reserves 与 user state 响应", async () => {
    const client = {
      allBorrowLendReserveStates: async () => [
        [
          7,
          {
            supplyYearlyRate: "0.01",
            borrowYearlyRate: "0.05",
            oraclePx: "2",
            ltv: "0.5",
            totalSupplied: "20",
            totalBorrowed: "3",
          },
        ],
      ],
      borrowLendUserState: async () => ({
        tokenToState: [
          [7, { supply: { basis: "3", value: "4" }, borrow: { basis: "1", value: "2" } }],
        ],
      }),
    } as unknown as InfoClient;
    const repository = new LendingRepository(client);

    expect((await repository.getReserves())[0]?.token).toBe(7);
    expect((await repository.getAccountState(ADDRESS)).positionFor(7)?.supplyValue.toFixed()).toBe(
      "4",
    );
  });

  it("非法协议值进入 query error，而不是假零", async () => {
    const client = {
      allBorrowLendReserveStates: async () => [
        [
          7,
          {
            supplyYearlyRate: "oops",
            borrowYearlyRate: "0.05",
            oraclePx: "2",
            ltv: "0.5",
            totalSupplied: "20",
            totalBorrowed: "3",
          },
        ],
      ],
    } as unknown as InfoClient;

    await expect(new LendingRepository(client).getReserves()).rejects.toThrow(
      "Invalid lending reserve",
    );
  });

  describe("getInterestHistory", () => {
    const row = (time: number, token = "USDC", borrow = "0.0", supply = "0.1") => ({
      time,
      token,
      borrow,
      supply,
    });

    it("从 0 起按官方 CSV 口径续页：去掉与上页末行重叠的行，空页即止，产出新→旧", async () => {
      const userBorrowLendInterest = vi
        .fn()
        .mockResolvedValueOnce([row(1), row(2), row(3, "USDC"), row(3, "USDT")])
        // 续页从上页末行 time 起：同一时刻的两行重叠，USDH 是新行
        .mockResolvedValueOnce([row(3, "USDC"), row(3, "USDT"), row(3, "USDH"), row(4)])
        .mockResolvedValueOnce([row(4)]);
      const repository = new LendingRepository({
        userBorrowLendInterest,
      } as unknown as InfoClient);

      const records = await repository.getInterestHistory(ADDRESS);

      expect(records.map((record) => record.id)).toEqual([
        "4-USDC",
        "3-USDH",
        "3-USDT",
        "3-USDC",
        "2-USDC",
        "1-USDC",
      ]);
      expect(userBorrowLendInterest.mock.calls.map(([params]) => params)).toEqual([
        { user: ADDRESS, startTime: 0 },
        { user: ADDRESS, startTime: 3 },
        { user: ADDRESS, startTime: 4 },
      ]);
    });

    it("首页为空 ⇒ 一次请求、空历史", async () => {
      const userBorrowLendInterest = vi.fn().mockResolvedValue([]);
      const records = await new LendingRepository({
        userBorrowLendInterest,
      } as unknown as InfoClient).getInterestHistory(ADDRESS);

      expect(records).toEqual([]);
      expect(userBorrowLendInterest).toHaveBeenCalledTimes(1);
    });

    it("Paid = −borrow、Earned = supply；非法值进 query error", async () => {
      const ok = new LendingRepository({
        userBorrowLendInterest: vi
          .fn()
          .mockResolvedValueOnce([row(1, "USDC", "0.25", "0.5")])
          .mockResolvedValue([]),
      } as unknown as InfoClient);
      const [record] = await ok.getInterestHistory(ADDRESS);
      expect(record?.paid.toFixed()).toBe("-0.25");
      expect(record?.earned.toFixed()).toBe("0.5");

      const bad = new LendingRepository({
        userBorrowLendInterest: vi.fn().mockResolvedValue([row(1, "USDC", "oops")]),
      } as unknown as InfoClient);
      await expect(bad.getInterestHistory(ADDRESS)).rejects.toThrow("Invalid earn interest");
    });
  });
});
