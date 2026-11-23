import { decodeFunctionData, erc20Abi, maxUint256 } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";

import { createUsdtSwapChain } from "./UsdtSwapChain";

const WALLET = "0x1111111111111111111111111111111111111111";
const USDT = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
const SPENDER = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const HASH = `0x${"c".repeat(64)}`;

function makeChain(reportedChain = "0xa4b1") {
  // eth_chainId 报 `reportedChain`（默认 Arbitrum One = 42161）；其余方法回 tx hash。
  const request = vi.fn(async ({ method }: { method: string }) =>
    method === "eth_chainId" ? reportedChain : HASH,
  );
  const wallet: SessionWallet = {
    address: WALLET,
    custody: "local",
    label: "Privy",
    getEthereumProvider: () => Promise.resolve({ request }),
    switchChain: vi.fn(),
  };
  const chain = createUsdtSwapChain({
    wallet,
    rpcUrl: "https://example.invalid",
    chainId: 42161,
    usdt: { address: USDT, decimals: 6 },
    usdc: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 },
  });
  return { chain, request };
}

describe("UsdtSwapChain wire", () => {
  it("approve 发往 USDT 合约，calldata 批给 spender 的恰好是本笔额度（非无限授权）", async () => {
    const { chain, request } = makeChain();

    await expect(chain.sendApprove(SPENDER, 5_000_000n)).resolves.toBe(HASH);

    const sendCall = request.mock.calls.find(([a]) => a.method === "eth_sendTransaction");
    const [{ method, params }] = sendCall as [
      {
        method: string;
        params: [{ from: string; to: string; value: string; data: `0x${string}` }];
      },
    ];
    expect(method).toBe("eth_sendTransaction");
    expect(params[0]).toMatchObject({ from: WALLET, to: USDT, value: "0x0", chainId: "0xa4b1" });
    const decoded = decodeFunctionData({ abi: erc20Abi, data: params[0].data });
    expect(decoded.functionName).toBe("approve");
    expect(decoded.args).toEqual([SPENDER, 5_000_000n]);
    expect(decoded.args?.[1]).not.toBe(maxUint256);
  });

  it("swap 原样发送 quote 的交易（value 0，带 LI.FI gasLimit）", async () => {
    const { chain, request } = makeChain();

    await chain.sendSwap({ to: SPENDER, data: "0x4666fc80", chainId: 42161, gas: "0x2d9aa2" });

    expect(request).toHaveBeenCalledWith({
      method: "eth_sendTransaction",
      params: [
        {
          from: WALLET,
          value: "0x0",
          to: SPENDER,
          data: "0x4666fc80",
          gas: "0x2d9aa2",
          chainId: "0xa4b1",
        },
      ],
    });
  });

  it("🔴 内嵌钱包停在别的链 ⇒ ChainSwitchError，eth_sendTransaction 从不调用", async () => {
    const { chain, request } = makeChain("0x1");

    await expect(chain.sendApprove(SPENDER, 1n)).rejects.toMatchObject({
      name: "ChainSwitchError",
    });
    expect(request.mock.calls.some(([a]) => a.method === "eth_sendTransaction")).toBe(false);
  });

  it("provider 回非法 hash ⇒ 抛错（视为未提交）", async () => {
    const { chain, request } = makeChain();
    request.mockImplementation(async ({ method }: { method: string }) =>
      method === "eth_chainId" ? "0xa4b1" : "nope",
    );

    await expect(chain.sendApprove(SPENDER, 1n)).rejects.toThrow(/invalid tx hash/);
  });
});
