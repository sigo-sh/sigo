import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { SessionWallet } from "../application/authPorts";
import { AccountTypeSwitchRejectedError } from "../domain/accountTypeSwitch";
import { AccountModeRepository } from "./AccountModeRepository";

const MASTER = "0x0000000000000000000000000000000000000001" as Address;

function masterWallet(): SessionWallet {
  return {
    address: MASTER,
    custody: "phone",
    label: "Test wallet",
    getEthereumProvider: vi.fn(),
    switchChain: vi.fn(),
  };
}

describe("AccountModeRepository", () => {
  it("读取 userAbstraction 原始模式", async () => {
    const userAbstraction = vi.fn().mockResolvedValue("unifiedAccount");
    const repository = new AccountModeRepository({
      createInfo: () => ({ userAbstraction }),
      createExchange: vi.fn(),
    });

    await expect(repository.getMode(MASTER)).resolves.toBe("unifiedAccount");
    expect(userAbstraction).toHaveBeenCalledWith({ user: MASTER });
  });

  it.each([
    ["unified", "unifiedAccount"],
    ["portfolioMargin", "portfolioMargin"],
    ["manual", "disabled"],
  ] as const)("%s 走 master-signed userSetAbstraction(%s)", async (type, abstraction) => {
    const userSetAbstraction = vi.fn().mockResolvedValue({ status: "ok" });
    const wallet = masterWallet();
    const nextNonce = vi.fn(() => 1_000);
    const createExchange = vi.fn(() => ({ userSetAbstraction }));
    const repository = new AccountModeRepository({
      createInfo: () => ({ userAbstraction: vi.fn() }),
      createExchange,
    });

    await repository.changeType(wallet, nextNonce, type);

    expect(createExchange).toHaveBeenCalledWith(wallet, nextNonce);
    expect(userSetAbstraction).toHaveBeenCalledWith({ user: MASTER, abstraction });
  });

  it("HL 切换拒单归为结构化错误，不透传原文", async () => {
    const hlError = new Error(
      "Cannot modify portfolio margin with open positions, open orders, active TWAP orders, borrows, or assets supplied to earn",
    );
    const repository = new AccountModeRepository({
      createInfo: () => ({ userAbstraction: vi.fn() }),
      createExchange: () => ({ userSetAbstraction: vi.fn().mockRejectedValue(hlError) }),
    });

    const failure = repository.changeType(masterWallet(), () => 1, "unified");

    await expect(failure).rejects.toBeInstanceOf(AccountTypeSwitchRejectedError);
    await expect(failure).rejects.toMatchObject({
      kind: "accountTypeSwitchBlocked",
      cause: hlError,
    });
  });

  it("非切换类错误（用户拒签等）原样抛出", async () => {
    const rejected = new Error("User rejected the request.");
    const repository = new AccountModeRepository({
      createInfo: () => ({ userAbstraction: vi.fn() }),
      createExchange: () => ({ userSetAbstraction: vi.fn().mockRejectedValue(rejected) }),
    });

    await expect(repository.changeType(masterWallet(), () => 1, "manual")).rejects.toBe(rejected);
  });
});
