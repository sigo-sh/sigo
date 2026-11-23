import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { VaultsInfoRepository, type VaultsInfoClient } from "./VaultsInfoRepository";

const VAULT_ADDRESS = asAddress("0x49d05977597b22e3c73d654c351adde9d9920e18");
const USER_ADDRESS = asAddress("0x220284695a0a66948d371bb6af7e38223c99bf54");
const NOW = 1_787_725_000_000;

describe("VaultsInfoRepository", () => {
  it("只投影 vault deposits/withdrawals，金额保持十进制字符串并按时间倒序", async () => {
    const userNonFundingLedgerUpdates = vi.fn().mockResolvedValue([
      {
        time: NOW - 2,
        hash: "0xdeposit",
        delta: { type: "vaultDeposit", vault: VAULT_ADDRESS, usdc: "10.0000000001" },
      },
      {
        time: NOW,
        hash: "0xwithdraw",
        delta: {
          type: "vaultWithdraw",
          vault: VAULT_ADDRESS,
          user: USER_ADDRESS,
          requestedUsd: "110.585665",
          commission: "1.058566",
          closingCost: "0.0",
          basis: "99.999999",
          netWithdrawnUsd: "109.527099",
        },
      },
      {
        time: NOW - 1,
        hash: "0xtransfer",
        delta: { type: "internalTransfer" },
      },
    ]);
    const repository = new VaultsInfoRepository(
      { userNonFundingLedgerUpdates } as unknown as VaultsInfoClient,
      () => NOW,
    );

    await expect(repository.getVaultLedgerHistory(VAULT_ADDRESS)).resolves.toEqual([
      {
        kind: "withdrawal",
        time: NOW,
        hash: "0xwithdraw",
        vaultAddress: VAULT_ADDRESS,
        user: USER_ADDRESS,
        requestedUsd: "110.585665",
        commissionUsd: "1.058566",
        closingCostUsd: "0",
        basisUsd: "99.999999",
        netWithdrawnUsd: "109.527099",
      },
      {
        kind: "deposit",
        time: NOW - 2,
        hash: "0xdeposit",
        vaultAddress: VAULT_ADDRESS,
        amountUsd: "10.0000000001",
      },
    ]);
    expect(userNonFundingLedgerUpdates).toHaveBeenCalledWith({
      user: VAULT_ADDRESS,
      startTime: NOW - 90 * 24 * 60 * 60 * 1000,
    });
  });
});
