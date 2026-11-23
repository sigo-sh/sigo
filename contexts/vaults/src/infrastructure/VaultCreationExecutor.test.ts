import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { executeVaultCreation } from "./VaultCreationExecutor";

const address = asAddress("0x2222222222222222222222222222222222222222");
const intent = { name: "  Alpha  ", description: "  Momentum strategy  ", initialDeposit: "100.1" };

describe("executeVaultCreation", () => {
  it("trim 文本，精确金额进入 SDK，返回新 vault Address", async () => {
    const createVault = vi.fn().mockResolvedValue({ response: { data: address } });
    await expect(executeVaultCreation({ createVault }, intent)).resolves.toBe(address);
    expect(createVault).toHaveBeenCalledWith({
      name: "Alpha",
      description: "Momentum strategy",
      initialUsd: 100_100_000,
    });
  });

  it.each([
    { ...intent, name: "ab" },
    { ...intent, name: "x".repeat(51) },
    { ...intent, description: "short" },
    { ...intent, description: "x".repeat(251) },
    { ...intent, initialDeposit: "99.99" },
    { ...intent, initialDeposit: "100.1234567" },
    { ...intent, initialDeposit: "9007199254.740992" },
  ])("非法 intent 在 SDK 前拒绝：%j", async (invalid) => {
    const createVault = vi.fn();
    await expect(executeVaultCreation({ createVault }, invalid)).rejects.toThrow();
    expect(createVault).not.toHaveBeenCalled();
  });

  it("L1 原始拒绝原因向上透传", async () => {
    const rejection = new Error("Insufficient balance to create vault");
    const createVault = vi.fn().mockRejectedValue(rejection);
    await expect(executeVaultCreation({ createVault }, intent)).rejects.toBe(rejection);
  });
});
