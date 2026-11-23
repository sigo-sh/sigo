// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { SessionWallet } from "../../application/authPorts";
import { ACCOUNT_MODE_QUERY_KEY } from "../../infrastructure/accountModeQueryKey";
import { AccountContext, type AccountContextValue } from "../providers/accountContext";
import { useAccountMode, useChangeAccountType } from "./useAccountMode";

const MASTER = "0x0000000000000000000000000000000000000001" as Address;
const PLATFORM = createTestPlatformRuntime();
const { changeTypeMock, getModeMock } = vi.hoisted(() => ({
  changeTypeMock: vi.fn(),
  getModeMock: vi.fn(),
}));

vi.mock("../../infrastructure/AccountModeRepository", () => ({
  createAccountModeRepository: () => ({
    changeType: changeTypeMock,
    getMode: getModeMock,
  }),
}));

function wallet(): SessionWallet {
  return {
    address: MASTER,
    custody: "phone",
    label: "Test wallet",
    getEthereumProvider: vi.fn(),
    switchChain: vi.fn(),
  };
}

function createWrapper(masterWallet: SessionWallet | null = wallet(), gcTime?: number) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, ...(gcTime === undefined ? {} : { gcTime }) },
      mutations: { retry: false },
    },
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const nextMasterNonce = vi.fn(() => 1_000);
  const auth = { masterWallet, nextMasterNonce } as unknown as AccountContextValue;
  return {
    queryClient,
    invalidate,
    nextMasterNonce,
    wrapper: ({ children }: { children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, PLATFORM)]}>
        <AccountContext value={auth}>
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </AccountContext>
      </RuntimeRegistryProvider>
    ),
  };
}

beforeEach(() => {
  changeTypeMock.mockReset();
  getModeMock.mockReset();
});

describe("useAccountMode", () => {
  it("从 account context 的 HL ACL 读取账户模式", async () => {
    getModeMock.mockResolvedValue("unifiedAccount");
    const view = createWrapper();
    const { result } = renderHook(() => useAccountMode(MASTER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: view.wrapper,
    });

    await waitFor(() => expect(result.current.data).toBe("unifiedAccount"));
    expect(getModeMock).toHaveBeenCalledWith(MASTER);
  });

  it("常驻屏失焦（IDLE）不取数，但数据不进 gc：gcTime 过了切回仍直接显示上一份（ADR-0149）", async () => {
    getModeMock.mockResolvedValue("unifiedAccount");
    const view = createWrapper(wallet(), 0);
    const { result, rerender } = renderHook(
      ({ demand }: { demand: MarketDataDemand }) => useAccountMode(MASTER, demand),
      { wrapper: view.wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await waitFor(() => expect(result.current.data).toBe("unifiedAccount"));

    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    // gcTime 0：若 observer 退订，query 会在下一个宏任务被收掉。
    await new Promise((resolve) => setTimeout(resolve, 10));
    const cached = view.queryClient.getQueriesData({ queryKey: ACCOUNT_MODE_QUERY_KEY });
    expect(cached.map(([, data]) => data)).toEqual(["unifiedAccount"]);
    expect(getModeMock).toHaveBeenCalledTimes(1);

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(result.current.data).toBe("unifiedAccount");
    expect(result.current.isLoading).toBe(false);
  });
});

describe("useChangeAccountType", () => {
  it("同态提交 no-op，不触发签名", async () => {
    const view = createWrapper();
    const { result } = renderHook(() => useChangeAccountType("unifiedAccount"), {
      wrapper: view.wrapper,
    });

    await act(async () => {
      await expect(result.current.mutateAsync("unified")).resolves.toBe(false);
    });
    expect(changeTypeMock).not.toHaveBeenCalled();
  });

  it("使用 master wallet 与共享 nonce 提交，成功后刷新账户模式", async () => {
    changeTypeMock.mockResolvedValue(undefined);
    const masterWallet = wallet();
    const view = createWrapper(masterWallet);
    const { result } = renderHook(() => useChangeAccountType("unifiedAccount"), {
      wrapper: view.wrapper,
    });

    await act(async () => {
      await expect(result.current.mutateAsync("manual")).resolves.toBe(true);
    });

    expect(changeTypeMock).toHaveBeenCalledWith(masterWallet, view.nextMasterNonce, "manual");
    expect(view.invalidate).toHaveBeenCalledWith({ queryKey: ACCOUNT_MODE_QUERY_KEY });
  });

  it("master wallet 未就绪时 fail closed", async () => {
    const view = createWrapper(null);
    const { result } = renderHook(() => useChangeAccountType("unifiedAccount"), {
      wrapper: view.wrapper,
    });

    await act(async () => {
      await expect(result.current.mutateAsync("manual")).rejects.toThrow("Master wallet not ready");
    });
    expect(changeTypeMock).not.toHaveBeenCalled();
  });
});
