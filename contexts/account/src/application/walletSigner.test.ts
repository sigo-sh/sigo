/**
 * createWalletSigner —— SessionWallet → SigningWallet 适配测试
 * （自 hyperliquid-auth signerBridge.test.ts 平移，ADR-0055）。
 */
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { asAddress, NetworkConfig, type SigningWallet } from "@sigla/shared-kernel";

import { ContractWalletUnsupportedError } from "../domain/walletError";
import type { SessionWallet } from "./authPorts";
import { createUncheckedWalletSigner, createWalletSigner } from "./walletSigner";

// shared-kernel 不再导出网络单例（ADR-0323 §3）：测试自持实例，缺省网同旧单例（mainnet）。
const networkConfig = new NetworkConfig(null);

const MASTER_ACCOUNT = privateKeyToAccount(`0x${"2".repeat(64)}`);
const ADDRESS = asAddress(MASTER_ACCOUNT.address);
/** 模拟合约钱包：签名由另一把 key 产出，ecrecover 对不上 master 地址。 */
const OTHER_ACCOUNT = privateKeyToAccount(`0x${"3".repeat(64)}`);
const TYPED_DATA: Parameters<SigningWallet["signTypedData"]>[0] = {
  domain: {
    name: "Test",
    version: "1",
    chainId: networkConfig.getChainId(),
    verifyingContract: "0x0000000000000000000000000000000000000000" as const,
  },
  types: { Test: [{ name: "value", type: "uint256" }] },
  primaryType: "Test",
  message: { value: 1 },
};

function mkWallet(overrides: Partial<SessionWallet> = {}) {
  const requests: Array<{ method: string; params?: unknown }> = [];
  const switchCalls: number[] = [];
  const wallet: SessionWallet = {
    address: ADDRESS,
    custody: "local",
    label: "Local",
    getEthereumProvider: () =>
      Promise.resolve({
        request: (args: { method: string; params?: unknown }) => {
          requests.push(args);
          if (args.method === "eth_signTypedData_v4") {
            return MASTER_ACCOUNT.signTypedData(
              JSON.parse((args.params as [string, string])[1]) as Parameters<
                typeof MASTER_ACCOUNT.signTypedData
              >[0],
            );
          }
          return Promise.resolve(null);
        },
      }),
    switchChain: (chainId: number) => {
      switchCalls.push(chainId);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { wallet, requests, switchCalls };
}

describe("createWalletSigner", () => {
  it("local 钱包跳过切链并发 eth_signTypedData_v4", async () => {
    const { wallet, requests, switchCalls } = mkWallet();
    const signer = createWalletSigner(wallet, networkConfig);
    const sig = await signer.signTypedData(TYPED_DATA);
    await expect(MASTER_ACCOUNT.signTypedData(TYPED_DATA)).resolves.toBe(sig);
    expect(switchCalls).toEqual([]);
    expect(requests).toEqual([
      {
        method: "eth_signTypedData_v4",
        params: [ADDRESS, JSON.stringify(TYPED_DATA)],
      },
    ]);
  });

  it.each([
    ["createWalletSigner", createWalletSigner],
    ["createUncheckedWalletSigner", createUncheckedWalletSigner],
  ])(
    "%s：provider 返回非 hex → NonHexSignatureError（按 name 判 POST 之前失败）",
    async (_, create) => {
      const { wallet } = mkWallet();
      const signer = create(
        {
          ...wallet,
          getEthereumProvider: () =>
            Promise.resolve({ request: () => Promise.resolve("not-a-sig") }),
        },
        networkConfig,
      );
      await expect(signer.signTypedData({} as never)).rejects.toMatchObject({
        name: "NonHexSignatureError",
        message: expect.stringContaining("non-hex signature"),
      });
    },
  );

  it("getAddresses / getChainId 静态返回", async () => {
    const { wallet } = mkWallet();
    const signer = createWalletSigner(wallet, networkConfig);
    expect(await signer.getAddresses()).toEqual([ADDRESS]);
    expect(await signer.getChainId()).toBe(networkConfig.getChainId());
  });
});

describe("master signer 合约钱包校验", () => {
  function contractLikeWallet(): SessionWallet {
    const { wallet } = mkWallet();
    return {
      ...wallet,
      getEthereumProvider: () =>
        Promise.resolve({
          request: (args: { method: string; params?: unknown }) =>
            OTHER_ACCOUNT.signTypedData(
              JSON.parse((args.params as [string, string])[1]) as Parameters<
                typeof OTHER_ACCOUNT.signTypedData
              >[0],
            ),
        }),
    };
  }

  it("createWalletSigner：签名对不上 master → ContractWalletUnsupportedError", async () => {
    const signer = createWalletSigner(contractLikeWallet(), networkConfig);
    await expect(signer.signTypedData(TYPED_DATA)).rejects.toBeInstanceOf(
      ContractWalletUnsupportedError,
    );
  });

  it("createUncheckedWalletSigner：不校验，原样回传钱包签名", async () => {
    const signer = createUncheckedWalletSigner(contractLikeWallet(), networkConfig);
    await expect(signer.signTypedData(TYPED_DATA)).resolves.toBe(
      await OTHER_ACCOUNT.signTypedData(TYPED_DATA),
    );
  });
});
