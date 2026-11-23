import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { readWalletNativeBalance } from "./NativeBalanceReader";

const { getBalanceMock } = vi.hoisted(() => ({ getBalanceMock: vi.fn() }));

vi.mock("viem", () => ({
  createPublicClient: () => ({ getBalance: getBalanceMock }),
  http: () => undefined,
}));

const NETWORK = { getRpcUrl: () => "https://rpc.example" };
const OWNER = asAddress("0x1111111111111111111111111111111111111111");

describe("readWalletNativeBalance", () => {
  it("wei → ETH（÷1e18，BigNumber 精确）", async () => {
    getBalanceMock.mockResolvedValueOnce(1_500_000_000_000_000_000n); // 1.5 ETH
    const eth = await readWalletNativeBalance(NETWORK, OWNER);
    expect(eth).toBeInstanceOf(BigNumber);
    expect(eth.toFixed()).toBe("1.5");
  });

  it("零余额 → 0", async () => {
    getBalanceMock.mockResolvedValueOnce(0n);
    const eth = await readWalletNativeBalance(NETWORK, OWNER);
    expect(eth.toFixed()).toBe("0");
  });

  it("查询 owner 地址", async () => {
    getBalanceMock.mockResolvedValueOnce(0n);
    await readWalletNativeBalance(NETWORK, OWNER);
    expect(getBalanceMock).toHaveBeenCalledWith({ address: OWNER });
  });
});
