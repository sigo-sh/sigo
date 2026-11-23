import { describe, expect, it } from "vitest";

import { canWithdrawFromVault, isVaultWithdrawLocked, type VaultTransferIntent } from "./Vault";

describe("Vault domain 种子", () => {
  it("VaultTransferIntent 形态(目标金库地址 + isDeposit + usd)", () => {
    const intent: VaultTransferIntent = {
      vaultAddress: "0x1234567890123456789012345678901234567890",
      isDeposit: true,
      usd: "100",
    };
    expect(intent.isDeposit).toBe(true);
    expect(intent.usd).toBe("100");
  });
});

describe("canWithdrawFromVault", () => {
  it.each(["0", "-1", "NaN"])("原始权益%s不能打开提款入口", (equity) => {
    expect(canWithdrawFromVault({ yourDepositUsd: equity, followerState: null })).toBe(false);
  });
  it("dust原权益仍可打开入口，不按展示舍位值或全局maxWithdrawable判断", () => {
    const detail = {
      yourDepositUsd: "0.000333",
      followerState: null,
      maxWithdrawableUsd: "0",
    };
    expect(canWithdrawFromVault(detail)).toBe(true);
  });
  it("当前follower零权益优先于过期discovery正权益", () => {
    expect(
      canWithdrawFromVault({
        yourDepositUsd: "5",
        followerState: {
          user: "0x1",
          vaultEquityUsd: "0",
          pnlUsd: "0",
          allTimePnlUsd: "0",
          daysFollowing: 0,
          vaultEntryTime: 0,
          lockupUntil: 0,
        },
      }),
    ).toBe(false);
  });
});

describe("isVaultWithdrawLocked（SIGLA-1259）", () => {
  it("未存款（无 followerState）不算锁定", () => {
    expect(isVaultWithdrawLocked({ followerState: null }, 1_000)).toBe(false);
  });

  it("lockupUntil 在未来 → 锁定", () => {
    expect(
      isVaultWithdrawLocked(
        {
          followerState: {
            user: "0x1",
            vaultEquityUsd: "5",
            pnlUsd: "0",
            allTimePnlUsd: "0",
            daysFollowing: 0,
            vaultEntryTime: 0,
            lockupUntil: 2_000,
          },
        },
        1_000,
      ),
    ).toBe(true);
  });

  it("lockupUntil 等于 now（刚到期边界）→ 不算锁定", () => {
    expect(
      isVaultWithdrawLocked(
        {
          followerState: {
            user: "0x1",
            vaultEquityUsd: "5",
            pnlUsd: "0",
            allTimePnlUsd: "0",
            daysFollowing: 0,
            vaultEntryTime: 0,
            lockupUntil: 1_000,
          },
        },
        1_000,
      ),
    ).toBe(false);
  });

  it("lockupUntil 已过去 → 不算锁定", () => {
    expect(
      isVaultWithdrawLocked(
        {
          followerState: {
            user: "0x1",
            vaultEquityUsd: "5",
            pnlUsd: "0",
            allTimePnlUsd: "0",
            daysFollowing: 0,
            vaultEntryTime: 0,
            lockupUntil: 999,
          },
        },
        1_000,
      ),
    ).toBe(false);
  });
});
