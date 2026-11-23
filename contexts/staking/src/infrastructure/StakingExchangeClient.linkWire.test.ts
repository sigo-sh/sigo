// Staking Link 的线上契约锁：经真 SDK `ExchangeClient` 走到 `/exchange` 请求体与 EIP-712 typed data，
// 两步 payload 逐字段对拍 SIGLA-1011 spike 的 testnet 实签请求（FINDINGS §1）。只桩 fetch 与钱包 provider。
// 差异：spike 手写请求带 `vaultAddress: null, expiresAfter: null`，SDK 省略这两个空字段（语义等价）。
import { afterEach, describe, expect, it, vi } from "vitest";

import { NetworkConfig, type Address } from "@sigla/shared-kernel";

import {
  createStakingExchange,
  executeStakingLink,
  type StakingActionWallet,
} from "./StakingExchangeClient";

const TRADING = "0x8d18FC5Aa60a36Dc09ED46c2456e9236c670b261" as Address;
const STAKING = "0x91697f31f6d6eFefF708eE44ff90673F9Ad93788" as Address;
const NONCE = 1_791_213_036_626;
// 结构合法的 65 bytes 签名（r ‖ s ‖ v=27）；本测试不验签，只锁载荷。
const DUMMY_SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b`;

afterEach(() => {
  vi.unstubAllGlobals();
});

function harness(signer: Address) {
  const typedData: unknown[] = [];
  const wallet: StakingActionWallet = {
    address: signer,
    custody: "local",
    label: "test",
    getEthereumProvider: () =>
      Promise.resolve({
        request: ({ method, params }: { method: string; params?: unknown }) => {
          if (method !== "eth_signTypedData_v4") return Promise.resolve(null);
          typedData.push(JSON.parse((params as [string, string])[1]));
          return Promise.resolve(DUMMY_SIGNATURE);
        },
      }),
    switchChain: () => Promise.resolve(),
  };
  const fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ status: "ok", response: { type: "default" } }), {
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const network = new NetworkConfig(null);
  network.seedDefaultNetwork("testnet");
  const exchange = createStakingExchange(network, wallet, () => NONCE);
  const body = (): Record<string, unknown> =>
    JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
  return { exchange, typedData, body, network };
}

const LINK_TYPES = {
  "HyperliquidTransaction:LinkStakingUser": [
    { name: "hyperliquidChain", type: "string" },
    { name: "user", type: "address" },
    { name: "isFinalize", type: "bool" },
    { name: "nonce", type: "uint64" },
  ],
};

describe("linkStakingUser 线上载荷", () => {
  it("step 1 · trading 方：/exchange body 与 spike 实签请求的 action 同形", async () => {
    const { exchange, typedData, body, network } = harness(TRADING);
    await executeStakingLink(exchange, { role: "trading", peer: STAKING });

    expect(body()).toEqual({
      action: {
        type: "linkStakingUser",
        signatureChainId: `0x${network.getChainId().toString(16)}`,
        hyperliquidChain: "Testnet",
        user: STAKING.toLowerCase(),
        isFinalize: false,
        nonce: NONCE,
      },
      nonce: NONCE,
      signature: { r: `0x${"11".repeat(32)}`, s: `0x${"22".repeat(32)}`, v: 27 },
    });
    expect(typedData).toEqual([
      expect.objectContaining({
        primaryType: "HyperliquidTransaction:LinkStakingUser",
        domain: expect.objectContaining({
          name: "HyperliquidSignTransaction",
          version: "1",
          chainId: network.getChainId(),
          verifyingContract: "0x0000000000000000000000000000000000000000",
        }),
        types: expect.objectContaining(LINK_TYPES),
        message: {
          hyperliquidChain: "Testnet",
          user: STAKING.toLowerCase(),
          isFinalize: false,
          nonce: NONCE,
        },
      }),
    ]);
  });

  it("step 2 · staking 方：user = trading 地址，isFinalize true", async () => {
    const { exchange, typedData, body } = harness(STAKING);
    await executeStakingLink(exchange, { role: "staking", peer: TRADING });

    expect(body()).toMatchObject({
      action: {
        type: "linkStakingUser",
        user: TRADING.toLowerCase(),
        isFinalize: true,
        nonce: NONCE,
      },
    });
    expect(typedData).toEqual([
      expect.objectContaining({
        message: expect.objectContaining({ user: TRADING.toLowerCase(), isFinalize: true }),
      }),
    ]);
  });
});
