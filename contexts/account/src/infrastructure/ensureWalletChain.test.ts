import { UserRejectedRequestError } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "../application/authPorts";
import { ChainSwitchError } from "../domain/walletError";
import { ensureWalletChain } from "./ensureWalletChain";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const ARBITRUM_SEPOLIA = 421_614;
const HYPEREVM_TESTNET = 998;

function makeWallet(chainId: number, switchError?: unknown, targetChainId = ARBITRUM_SEPOLIA) {
  let currentChainId = chainId;
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === "eth_chainId") return `0x${currentChainId.toString(16)}`;
    if (method === "wallet_switchEthereumChain") {
      if (switchError) throw switchError;
      currentChainId = targetChainId;
    }
    return null;
  });
  const wallet: SessionWallet = {
    address: ADDRESS,
    custody: "local",
    label: "Test Wallet",
    getEthereumProvider: async () => ({ request }),
    switchChain: vi.fn(),
  };
  return { wallet, request };
}

describe("ensureWalletChain", () => {
  it("已在目标链时不请求切链", async () => {
    const { wallet, request } = makeWallet(ARBITRUM_SEPOLIA);

    await ensureWalletChain(wallet, ARBITRUM_SEPOLIA);

    expect(request).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: "wallet_switchEthereumChain" }),
    );
  });

  it("不在目标链时切到目标链", async () => {
    const { wallet, request } = makeWallet(1);

    await ensureWalletChain(wallet, ARBITRUM_SEPOLIA);

    expect(request).toHaveBeenCalledWith(
      {
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x66eee" }],
      },
      undefined,
    );
  });

  it("HyperEVM testnet 使用 998，绝不误用 Arbitrum signature chain", async () => {
    const { wallet, request } = makeWallet(ARBITRUM_SEPOLIA, undefined, HYPEREVM_TESTNET);

    await ensureWalletChain(wallet, HYPEREVM_TESTNET);

    expect(request).toHaveBeenCalledWith(
      {
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x3e6" }],
      },
      undefined,
    );
  });

  it("钱包返回 4902 时添加目标链后重试切链", async () => {
    let switchCalls = 0;
    let current = 1;
    const { wallet, request } = makeWallet(1);
    request.mockImplementation(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return `0x${current.toString(16)}`;
      if (method === "wallet_switchEthereumChain") {
        if (switchCalls++ === 0) {
          throw Object.assign(new Error("Unrecognized chain"), { code: 4902 });
        }
        current = ARBITRUM_SEPOLIA;
      }
      return null;
    });

    await ensureWalletChain(wallet, ARBITRUM_SEPOLIA);

    expect(request.mock.calls.map(([args]) => args.method)).toEqual([
      "eth_chainId",
      "wallet_switchEthereumChain",
      "wallet_addEthereumChain",
      "wallet_switchEthereumChain",
      "eth_chainId",
    ]);
  });

  it("切链 resolve 但钱包实际没换链 ⇒ ChainSwitchError（回读确认）", async () => {
    const request = vi.fn(async ({ method }: { method: string }) =>
      method === "eth_chainId" ? "0x1" : null,
    );
    const wallet = {
      address: ADDRESS,
      custody: "local",
      label: "Test Wallet",
      getEthereumProvider: async () => ({ request }),
      switchChain: vi.fn(),
    } as SessionWallet;

    await expect(ensureWalletChain(wallet, ARBITRUM_SEPOLIA)).rejects.toBeInstanceOf(
      ChainSwitchError,
    );
  });

  it.each([
    new UserRejectedRequestError(new Error("User rejected")),
    new Error("wallet unavailable"),
  ])("切链失败统一抛 ChainSwitchError", async (error) => {
    const { wallet } = makeWallet(1, error);

    await expect(ensureWalletChain(wallet, ARBITRUM_SEPOLIA)).rejects.toBeInstanceOf(
      ChainSwitchError,
    );
  });
});
