/**
 * localWalletSource —— 私钥 → 本地签名 SessionWallet（ADR-0058 方案B agent + web DEV 共用）。
 * 验证：SessionWallet 形状（local）、eth_signTypedData_v4 真签可验、不支持方法 fail-fast。
 */
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { createLocalWalletSource } from "./localWalletSource";

// Anvil account #0（公开测试私钥，无资产）。
const PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;

const TYPED_DATA = {
  domain: {
    name: "Exchange",
    version: "1",
    chainId: 1337,
    verifyingContract: "0x0000000000000000000000000000000000000000",
  },
  types: { Agent: [{ name: "source", type: "string" }] },
  primaryType: "Agent",
  message: { source: "a" },
} as const;

describe("createLocalWalletSource", () => {
  // 本地私钥 = 本机拿着 ⇒ custody "local"（静默签、无活动网络）。
  it("SessionWallet 形状：地址 = 私钥账户、custody=local", () => {
    const wallet = createLocalWalletSource(PK);
    expect(wallet.address.toLowerCase()).toBe(privateKeyToAccount(PK).address.toLowerCase());
    expect(wallet.custody).toBe("local");
    expect(wallet.label).toBe("Local");
  });

  it("eth_signTypedData_v4：按约定 params=[addr, JSON] 真签，与 viem 直签一致（非交互）", async () => {
    const wallet = createLocalWalletSource(PK);
    const provider = await wallet.getEthereumProvider();
    const sig = await provider.request({
      method: "eth_signTypedData_v4",
      params: [wallet.address, JSON.stringify(TYPED_DATA)],
    });
    const expected = await privateKeyToAccount(PK).signTypedData(
      TYPED_DATA as Parameters<ReturnType<typeof privateKeyToAccount>["signTypedData"]>[0],
    );
    expect(sig).toBe(expected);
  });

  it("不支持的方法 → 抛错（fail-fast，不静默吞）", async () => {
    const wallet = createLocalWalletSource(PK);
    const provider = await wallet.getEthereumProvider();
    await expect(provider.request({ method: "eth_sendTransaction" })).rejects.toThrow(
      "unsupported method",
    );
  });

  it("配置 transaction sender 后，eth_sendTransaction 携当前链与原始交易委托发送", async () => {
    const sendTransaction = vi.fn().mockResolvedValue("0xabc");
    const wallet = createLocalWalletSource(PK, { sendTransaction });
    const provider = await wallet.getEthereumProvider();
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x3e6" }],
    });

    await expect(
      provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: wallet.address,
            to: "0x2222222222222222222222222222222222222222",
            value: "0x38d7ea4c68000",
          },
        ],
      }),
    ).resolves.toBe("0xabc");
    expect(sendTransaction).toHaveBeenCalledWith({
      chainId: 998,
      from: wallet.address,
      to: "0x2222222222222222222222222222222222222222",
      value: "0x38d7ea4c68000",
      data: undefined,
    });
  });

  it("switchChain noop：本地 key 签任意链域，不切链", async () => {
    const wallet = createLocalWalletSource(PK);
    await expect(wallet.switchChain(42161)).resolves.toBeUndefined();
  });
});
