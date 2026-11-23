import { describe, expect, it, vi } from "vitest";

import {
  readHyperEvmWithdrawalGate,
  type HyperEvmWithdrawalGateClient,
} from "./HyperEvmWithdrawalGateReader";

const CORE_DEPOSIT_WALLET = "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206" as const;
const USDC = "0x2B3370eE501B4a559b57D449569354196457D8Ab" as const;
const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as const;

function client(values: { cdwPaused: unknown; usdcPaused: unknown; blacklisted: unknown }) {
  const readContract = vi.fn(
    (args: { address: string; functionName: string; args?: readonly string[] }) => {
      if (args.functionName === "isBlacklisted") return Promise.resolve(values.blacklisted);
      return Promise.resolve(
        args.address === CORE_DEPOSIT_WALLET ? values.cdwPaused : values.usdcPaused,
      );
    },
  );
  return { readContract, client: { readContract } as unknown as HyperEvmWithdrawalGateClient };
}

describe("readHyperEvmWithdrawalGate", () => {
  it("读 CoreDepositWallet.paused / USDC.paused / USDC.isBlacklisted(master)", async () => {
    const fake = client({ cdwPaused: false, usdcPaused: true, blacklisted: false });
    await expect(
      readHyperEvmWithdrawalGate(
        fake.client,
        { coreDepositWallet: CORE_DEPOSIT_WALLET, usdc: USDC },
        MASTER,
      ),
    ).resolves.toEqual({
      coreDepositWalletPaused: false,
      usdcPaused: true,
      recipientBlacklisted: false,
    });
    expect(fake.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: USDC, functionName: "isBlacklisted", args: [MASTER] }),
    );
  });

  it("返回非布尔视为读不到（抛出，由调用方 fail closed）", async () => {
    const fake = client({ cdwPaused: "0x", usdcPaused: false, blacklisted: false });
    await expect(
      readHyperEvmWithdrawalGate(
        fake.client,
        { coreDepositWallet: CORE_DEPOSIT_WALLET, usdc: USDC },
        MASTER,
      ),
    ).rejects.toThrow("non-boolean");
  });
});
