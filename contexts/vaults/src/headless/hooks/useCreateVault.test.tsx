// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingSigner } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import { useCreateVault } from "./useCreateVault";

const mocks = vi.hoisted(() => ({
  signer: undefined as TradingSigner | undefined,
  accountContext: vi.fn(() => ({ masterWallet: null })),
  createVault: vi.fn(),
}));
vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useTradingSigner: () => mocks.signer,
  useAccountContext: mocks.accountContext,
}));
// nonce / expiry / 冲突重试由 account registry 装进 signer.exchange（见 TradingSignerRegistry.test）；本 hook 只用它。
const signer: TradingSigner = {
  accountAddress: asAddress("0x1111111111111111111111111111111111111111"),
  agentAddress: asAddress("0x3333333333333333333333333333333333333333"),
  exchange: { createVault: mocks.createVault } as unknown as TradingSigner["exchange"],
  dispatchL1: { dispatch: vi.fn() },
  isCurrent: () => true,
};
const address = asAddress("0x2222222222222222222222222222222222222222");
const intent = { name: "Alpha", description: "Momentum strategy", initialDeposit: "100" };
function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}
afterEach(() => {
  mocks.signer = undefined;
  vi.clearAllMocks();
});

describe("useCreateVault", () => {
  it("官方 agent 创建路径走 signer.exchange，不依赖 master 钱包", async () => {
    mocks.signer = signer;
    mocks.createVault.mockResolvedValue({ response: { data: address } });
    const { result } = renderHook(() => useCreateVault(), { wrapper });
    let created;
    await act(async () => {
      created = await result.current.mutateAsync(intent);
    });
    expect(created).toBe(address);
    expect(mocks.accountContext).not.toHaveBeenCalled();
    expect(mocks.createVault).toHaveBeenCalledWith({
      name: "Alpha",
      description: "Momentum strategy",
      initialUsd: 100_000_000,
    });
  });

  it("TradingSigner 缺失时拒绝提交，不触达 SDK", async () => {
    const { result } = renderHook(() => useCreateVault(), { wrapper });
    await expect(act(() => result.current.mutateAsync(intent))).rejects.toThrow(
      "Trading signer not ready",
    );
    expect(mocks.createVault).not.toHaveBeenCalled();
  });

  it("旧身份在签名之前拒绝，不触达 SDK", async () => {
    mocks.signer = { ...signer, isCurrent: () => false };
    const { result } = renderHook(() => useCreateVault(), { wrapper });
    await expect(act(() => result.current.mutateAsync(intent))).rejects.toThrow(
      "Trading signer identity changed",
    );
    expect(mocks.createVault).not.toHaveBeenCalled();
  });

  it("创建费用或权限的 HL 拒绝原因原样透传", async () => {
    mocks.signer = signer;
    const rejection = new Error("Insufficient balance to create vault");
    mocks.createVault.mockRejectedValueOnce(rejection);
    const { result } = renderHook(() => useCreateVault(), { wrapper });
    await expect(act(() => result.current.mutateAsync(intent))).rejects.toBe(rejection);
  });
});
