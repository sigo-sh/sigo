/**
 * fetchWalletDeployed —— 集成测盯**唯一最容易静默错的一处**：`type=WALLET` 真的带上了。
 *
 * 漏传 type = relayer 缺省按 `SAFE` 回答 = 在问另一种钱包存不存在（ADR-0067 决策 5）——
 * 一个不报错、答案却是错钱包的 bug。故这里 mock 掉 `relayerClient`，验取数契约本身。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { fetchWalletDeployed } from "./fetchWalletDeployed";
import { relayerClient } from "./relayerClient";

vi.mock("./relayerClient", () => ({
  relayerClient: { get: vi.fn() },
}));

const mockGet = vi.mocked(relayerClient.get);
const WALLET = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");

function mockDeployed(deployed: boolean): void {
  mockGet.mockReturnValue({
    json: () => Promise.resolve({ deployed }),
  } as ReturnType<typeof mockGet>);
}

const paramsOfCall = (i: number) =>
  (mockGet.mock.calls[i]?.[1] as { searchParams: Record<string, unknown> }).searchParams;

afterEach(() => {
  mockGet.mockReset();
});

describe("fetchWalletDeployed", () => {
  it("🔴 `type=WALLET` 必传（缺省是 SAFE = 在问另一种钱包）", async () => {
    mockDeployed(false);
    await fetchWalletDeployed({ address: WALLET });
    expect(mockGet).toHaveBeenCalledWith("deployed", expect.anything());
    expect(paramsOfCall(0)["type"]).toBe("WALLET");
    expect(paramsOfCall(0)["address"]).toBe(WALLET);
  });

  it("deployed:true → true", async () => {
    mockDeployed(true);
    await expect(fetchWalletDeployed({ address: WALLET })).resolves.toBe(true);
  });

  it("deployed:false → false", async () => {
    mockDeployed(false);
    await expect(fetchWalletDeployed({ address: WALLET })).resolves.toBe(false);
  });

  it("透传 AbortSignal（换地址 / 卸载时取消在途请求）", async () => {
    mockDeployed(false);
    const signal = new AbortController().signal;
    await fetchWalletDeployed({ address: WALLET, signal });
    expect(mockGet.mock.calls[0]?.[1]).toMatchObject({ signal });
  });
});
