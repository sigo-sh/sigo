import { describe, expect, it, vi } from "vitest";

import { asAddress, isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import { executeVaultTransfer } from "./VaultTransferExecutor";

describe("executeVaultTransfer", () => {
  it("把 human USDC 精确换成 6 位整数后调用 vaultTransfer", async () => {
    const vaultTransfer = vi.fn().mockResolvedValue({ status: "ok" });

    await executeVaultTransfer(
      { vaultTransfer },
      {
        vaultAddress: asAddress("0x0000000000000000000000000000000000000001"),
        isDeposit: false,
        usd: "4.99",
      },
    );

    expect(vaultTransfer).toHaveBeenCalledWith({
      vaultAddress: "0x0000000000000000000000000000000000000001",
      isDeposit: false,
      usd: 4_990_000,
    });
  });
});

describe("executeVaultTransfer 落地口径", () => {
  it("超时 / 断线 = ambiguous", async () => {
    const vaultTransfer = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const error = await executeVaultTransfer(
      { vaultTransfer },
      {
        vaultAddress: asAddress("0x0000000000000000000000000000000000000001"),
        isDeposit: true,
        usd: "10",
      },
    ).catch((e: unknown) => e);
    expect(isAmbiguousUserSignedWrite(error)).toBe(true);
  });
});
