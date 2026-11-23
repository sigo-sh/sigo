// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { StakingInfoClient } from "../../infrastructure/StakingInfoRepository";
import { createStakingRuntime } from "../providers/stakingRuntime";
import { stakingRuntimeSlot } from "../providers/stakingRuntimeSlot";
import { useStakingTransfer, useTokenDelegate } from "./useStakingWrites";

const mocks = vi.hoisted(() => ({
  account: { masterWallet: null as SessionWallet | null, nextMasterNonce: () => 42 },
  exchange: { cDeposit: vi.fn(), cWithdraw: vi.fn(), tokenDelegate: vi.fn() },
  createStakingExchange: vi.fn(),
}));

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => mocks.account,
}));

vi.mock("../../infrastructure/StakingExchangeClient", async (importActual) => ({
  ...(await importActual<typeof import("../../infrastructure/StakingExchangeClient")>()),
  createStakingExchange: mocks.createStakingExchange,
}));

const masterWallet: SessionWallet = {
  address: "0x1111111111111111111111111111111111111111",
  custody: "phone",
  label: "Master",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};

const PLATFORM = createTestPlatformRuntime();
// 写口工厂走生产缺省（`createStakingExchange`，上面已替身化）；读口本测试不触达。
const STAKING = createStakingRuntime({ infoClient: {} as StakingInfoClient });

function wrapper({ children }: PropsWithChildren) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(
    RuntimeRegistryProvider,
    {
      create: () => [
        bindRuntime(platformRuntimeSlot, PLATFORM),
        bindRuntime(stakingRuntimeSlot, STAKING),
      ],
    },
    createElement(QueryClientProvider, { client: queryClient }, children),
  );
}

afterEach(() => {
  mocks.account.masterWallet = null;
  vi.clearAllMocks();
});

describe("useStakingTransfer / useTokenDelegate", () => {
  it("签名能力取自 Account Supplier：master 钱包 + 会话 nonce 源原样交给 exchange", async () => {
    mocks.account.masterWallet = masterWallet;
    mocks.createStakingExchange.mockReturnValue(mocks.exchange);
    const { result } = renderHook(() => useStakingTransfer(), { wrapper });

    await act(() => result.current.mutateAsync({ hype: "1.5", toStaking: true }));

    expect(mocks.createStakingExchange).toHaveBeenCalledWith(
      PLATFORM.network,
      masterWallet,
      mocks.account.nextMasterNonce,
    );
    expect(mocks.exchange.cDeposit).toHaveBeenCalledWith({ wei: 150_000_000 });
  });

  it("tokenDelegate 同取 Account Supplier，validator 小写提交", async () => {
    mocks.account.masterWallet = masterWallet;
    mocks.createStakingExchange.mockReturnValue(mocks.exchange);
    const { result } = renderHook(() => useTokenDelegate(), { wrapper });

    await act(() =>
      result.current.mutateAsync({
        validator: asAddress("0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
        hype: "2",
        isUndelegate: false,
      }),
    );

    expect(mocks.createStakingExchange).toHaveBeenCalledWith(
      PLATFORM.network,
      masterWallet,
      mocks.account.nextMasterNonce,
    );
    expect(mocks.exchange.tokenDelegate).toHaveBeenCalledWith({
      validator: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      wei: 200_000_000,
      isUndelegate: false,
    });
  });

  it("master 钱包缺席时拒绝提交", async () => {
    const { result } = renderHook(() => useStakingTransfer(), { wrapper });

    await expect(
      act(() => result.current.mutateAsync({ hype: "1", toStaking: false })),
    ).rejects.toThrow("master wallet not ready");
    expect(mocks.createStakingExchange).not.toHaveBeenCalled();
  });
});
