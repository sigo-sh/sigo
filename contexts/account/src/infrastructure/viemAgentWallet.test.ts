import { describe, expect, it, vi } from "vitest";

import { asAddress, type SigningWallet } from "@sigla/shared-kernel";

import { createViemAgentWallet, type Eip1193RequestProvider } from "./viemAgentWallet";

const AGENT = asAddress("0x2222222222222222222222222222222222222222");
const CHAIN_ID = 421614;
const SIGNATURE = `0x${"2".repeat(130)}` as const;

const SAMPLE_TYPED_DATA: Parameters<SigningWallet["signTypedData"]>[0] = {
  domain: {
    name: "Exchange",
    version: "1",
    chainId: CHAIN_ID,
    verifyingContract: "0x0000000000000000000000000000000000000000",
  },
  types: {
    Order: [{ name: "connectionId", type: "bytes32" }],
  },
  primaryType: "Order",
  message: {
    connectionId: "0x0000000000000000000000000000000000000000000000000000000000000002",
  },
};

function provider() {
  return {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_signTypedData_v4") return SIGNATURE;
      return null;
    }),
  } satisfies Eip1193RequestProvider;
}

function expectTypedDataSignRequest(call: unknown): void {
  const [request] = call as [{ method: string; params: readonly [string, string] }, unknown];
  expect(request.method).toBe("eth_signTypedData_v4");
  expect(request.params[0]).toBe(AGENT);
  const typedData = JSON.parse(request.params[1]) as { domain: { chainId: number } };
  expect(typedData.domain.chainId).toBe(CHAIN_ID);
}

describe("createViemAgentWallet", () => {
  it("signTypedData 前先请求 agent 钱包切到目标签名链", async () => {
    const p = provider();
    const switchChain = vi.fn(async () => undefined);
    const wallet = createViemAgentWallet(p, AGENT, { chainId: CHAIN_ID, switchChain });

    await expect(wallet.signTypedData(SAMPLE_TYPED_DATA)).resolves.toBe(SIGNATURE);
    expect(switchChain).toHaveBeenCalledWith(CHAIN_ID);
    expectTypedDataSignRequest(vi.mocked(p.request).mock.calls[0]);
  });

  it("switchChain 失败时回退原生 wallet_switchEthereumChain", async () => {
    const p = provider();
    const switchChain = vi.fn(async () => {
      throw new Error("switch failed");
    });
    const wallet = createViemAgentWallet(p, AGENT, { chainId: CHAIN_ID, switchChain });

    await expect(wallet.signTypedData(SAMPLE_TYPED_DATA)).resolves.toBe(SIGNATURE);
    expect(p.request).toHaveBeenNthCalledWith(1, {
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x66eee" }],
    });
    expectTypedDataSignRequest(vi.mocked(p.request).mock.calls[1]);
  });
});
