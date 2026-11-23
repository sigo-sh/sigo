import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { L1ActionError, type Address } from "@sigla/shared-kernel";

import type { LendingWriteCommand } from "../application/lendingWriteReceipt";
import { LendingCommandRepository } from "./LendingCommandRepository";

const AGENT = "0x2222222222222222222222222222222222222222" as Address;

function createRepository() {
  const borrowLend = vi.fn();
  const repository = new LendingCommandRepository(
    { borrowLend } as unknown as ExchangeClient,
    AGENT,
  );
  return { borrowLend, repository };
}

const asset = "USDC";

describe("LendingCommandRepository", () => {
  it.each([
    [{ operation: "supply", token: 150, asset, intent: { kind: "exact", amount: "1.23" } }, "1.23"],
    [{ operation: "supply", token: 150, asset, intent: { kind: "full" } }, null],
    [
      { operation: "withdraw", token: 150, asset, intent: { kind: "partial", amount: "1.23" } },
      "1.23",
    ],
    [{ operation: "withdraw", token: 150, asset, intent: { kind: "full" } }, null],
    [
      { operation: "borrow", token: 150, asset, intent: { kind: "partial", amount: "1.23" } },
      "1.23",
    ],
    [
      { operation: "repay", token: 150, asset, intent: { kind: "partial", amount: "1.23" } },
      "1.23",
    ],
    [{ operation: "repay", token: 150, asset, intent: { kind: "max" } }, null],
  ] as ReadonlyArray<readonly [LendingWriteCommand, string | null]>)(
    "%o 经 SDK 提交 numeric-token intent（expiry 由 client 缺省注入）",
    async (command, amount) => {
      const { borrowLend, repository } = createRepository();
      borrowLend.mockResolvedValue({ status: "ok", response: { type: "default" } });

      await expect(repository.borrowLend(command)).resolves.toBeUndefined();
      expect(borrowLend).toHaveBeenCalledWith({ operation: command.operation, token: 150, amount });
    },
  );

  it("HL 拒单转抛 L1ActionError(rejected) 并保住 response 原句；传输错误原样抛、不自动重试", async () => {
    const { borrowLend, repository } = createRepository();
    const transport = new Error("Failed to fetch");
    borrowLend
      .mockRejectedValueOnce(new ApiRequestError("Insufficient balance", "Command rejected"))
      .mockRejectedValueOnce(transport);
    const command: LendingWriteCommand = {
      operation: "repay",
      token: 0,
      asset,
      intent: { kind: "partial", amount: "1" },
    };

    const rejected = await repository.borrowLend(command).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(L1ActionError);
    expect(rejected).toMatchObject({ kind: "rejected", message: "Insufficient balance" });
    await expect(repository.borrowLend(command)).rejects.toBe(transport);
    expect(borrowLend).toHaveBeenCalledTimes(2);
  });

  it("signerAddress 报出 signer 的 agent 地址", async () => {
    const { repository } = createRepository();
    await expect(repository.signerAddress()).resolves.toBe(AGENT);
  });
});
