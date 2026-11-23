// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingSigner } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import { useVaultTransfer } from "./useVaultTransfer";

const mocks = vi.hoisted(() => ({
  signer: undefined as TradingSigner | undefined,
  accountContext: vi.fn(() => ({ masterWallet: null, nextMasterNonce: () => 42 })),
  vaultTransfer: vi.fn(),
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
  exchange: { vaultTransfer: mocks.vaultTransfer } as unknown as TradingSigner["exchange"],
  dispatchL1: { dispatch: vi.fn() },
  isCurrent: () => true,
};
const INTENT = {
  vaultAddress: asAddress("0x2222222222222222222222222222222222222222"),
  isDeposit: true,
  usd: "10.5",
};

function wrapper({ children }: PropsWithChildren) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

afterEach(() => {
  mocks.signer = undefined;
  vi.clearAllMocks();
});

describe("useVaultTransfer", () => {
  it("存取走 agent signer.exchange，不碰 master 钱包", async () => {
    mocks.signer = signer;
    const { result } = renderHook(() => useVaultTransfer(), { wrapper });

    await act(() => result.current.mutateAsync(INTENT));

    expect(mocks.vaultTransfer).toHaveBeenCalledTimes(1);
    expect(mocks.accountContext).not.toHaveBeenCalled();
    expect(mocks.vaultTransfer).toHaveBeenCalledWith({
      vaultAddress: INTENT.vaultAddress,
      isDeposit: true,
      usd: 10_500_000,
    });
  });

  it("TradingSigner 未就绪时拒绝提交，不触达 SDK", async () => {
    const { result } = renderHook(() => useVaultTransfer(), { wrapper });

    await expect(act(() => result.current.mutateAsync(INTENT))).rejects.toThrow(
      "Trading signer not ready",
    );
    expect(mocks.vaultTransfer).not.toHaveBeenCalled();
  });

  it("身份已失效的 signer 拒绝存取，不触达 SDK", async () => {
    mocks.signer = { ...signer, isCurrent: () => false };
    const { result } = renderHook(() => useVaultTransfer(), { wrapper });

    await expect(act(() => result.current.mutateAsync(INTENT))).rejects.toThrow(
      "Trading signer identity changed",
    );
    expect(mocks.vaultTransfer).not.toHaveBeenCalled();
  });

  it("Withdraw 仍提交目标 vault 与原金额，协议锁定期错误原样透传", async () => {
    mocks.signer = signer;
    const rejection = new Error("Cannot withdraw until lockup period expires");
    mocks.vaultTransfer.mockRejectedValueOnce(rejection);
    const { result } = renderHook(() => useVaultTransfer(), { wrapper });

    await expect(
      act(() => result.current.mutateAsync({ ...INTENT, isDeposit: false, usd: "1" })),
    ).rejects.toMatchObject({ message: rejection.message, cause: rejection });
    expect(mocks.vaultTransfer).toHaveBeenCalledWith({
      vaultAddress: INTENT.vaultAddress,
      isDeposit: false,
      usd: 1_000_000,
    });
  });
});
