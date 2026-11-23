import { describe, expect, it } from "vitest";

import type { VaultDetail, VaultPortfolioSnapshot } from "../domain/Vault";
import type { VaultLedgerEvent } from "../domain/VaultLedgerEvent";
import { deriveVaultPersonalPerformance } from "./vaultPersonalPerformance";

const vaultAddress = "0x0000000000000000000000000000000000000001";
const userAddress = "0x0000000000000000000000000000000000000002";

const portfolio: VaultPortfolioSnapshot = {
  range: "allTime",
  accountValueHistory: [
    { timestamp: 0, value: "1000" },
    { timestamp: 100, value: "1100" },
    { timestamp: 200, value: "990" },
  ],
  pnlHistory: [
    { timestamp: 0, value: "0" },
    { timestamp: 100, value: "100" },
    { timestamp: 200, value: "-10" },
  ],
  volumeUsd: "10000",
};

function detail(follower: boolean): VaultDetail {
  return {
    id: vaultAddress,
    name: "Test Vault",
    symbol: "TV",
    kind: "user",
    status: "open",
    leader: "0x0000000000000000000000000000000000000003",
    description: "",
    aprPct: "0",
    tvlUsd: "990",
    yourDepositUsd: follower ? "99" : "0",
    ageDays: 1,
    snapshot: {},
    portfolio: [portfolio],
    followerState: follower
      ? {
          user: userAddress,
          vaultEquityUsd: "99",
          pnlUsd: "-1",
          allTimePnlUsd: "-1",
          daysFollowing: 1,
          vaultEntryTime: 0,
          lockupUntil: 0,
        }
      : null,
    followers: [],
    leaderFractionPct: "0",
    leaderCommissionPct: "0",
    maxDistributableUsd: "0",
    maxWithdrawableUsd: "0",
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    relationship: "normal",
    parentVaultAddress: null,
    componentVaultAddresses: [],
  };
}

const deposit: VaultLedgerEvent = {
  kind: "deposit",
  time: 0,
  hash: "0xdeposit",
  vaultAddress,
  amountUsd: "100",
};

describe("deriveVaultPersonalPerformance", () => {
  it("用真实个人现金流和 vault 区间收益重建个人曲线，而非复用 vault 总体曲线", () => {
    const result = deriveVaultPersonalPerformance(detail(true), [deposit], [deposit]);

    expect(result?.portfolio[0]?.accountValueHistory).toEqual([
      { timestamp: 0, value: "100" },
      { timestamp: 100, value: "110" },
      { timestamp: 200, value: "99" },
    ]);
    expect(result?.portfolio[0]?.pnlHistory).toEqual([
      { timestamp: 0, value: "0" },
      { timestamp: 100, value: "10" },
      { timestamp: 200, value: "-1" },
    ]);
    expect(result?.portfolio[0]?.accountValueHistory).not.toEqual(portfolio.accountValueHistory);
    expect(result).toMatchObject({ allTimePnlUsd: "-1", unrealizedPnlUsd: "-1" });
  });

  it("没有 followerState 或缺少 entry deposit 历史时返回 N/A 契约", () => {
    expect(deriveVaultPersonalPerformance(detail(false), [deposit], [deposit])).toBeNull();
    expect(deriveVaultPersonalPerformance(detail(true), [], [deposit])).toBeNull();
  });
});
