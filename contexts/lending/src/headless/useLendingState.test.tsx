// @vitest-environment jsdom
import type { ReactNode } from "react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  useEarnInterest,
  useLendingAccountState,
  useLendingReserves,
  type LendingReadFreshness,
} from "./useLendingState";

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;
const getAccountState = vi.fn(() => Promise.resolve({ positions: [] }));
const getReserves = vi.fn(() => Promise.resolve([]));
const repository = { getAccountState, getReserves };

vi.mock("./lendingRuntimeSlot", () => ({ useLendingRepository: () => repository }));

function useBoth(freshness: LendingReadFreshness) {
  return {
    reserves: useLendingReserves(freshness),
    account: useLendingAccountState(ADDRESS, freshness),
  };
}

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function mount(client: QueryClient, freshness: LendingReadFreshness) {
  function Wrapper({ children }: { readonly children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return renderHook(() => useBoth(freshness), { wrapper: Wrapper });
}

describe("useLendingState freshness", () => {
  beforeEach(() => {
    getAccountState.mockClear();
    getReserves.mockClear();
  });
  afterEach(() => {
    focusManager.setFocused(undefined);
  });

  it("cached：staleTime 内再次挂载与窗口聚焦都不回读", async () => {
    const client = createClient();
    const first = mount(client, "cached");
    await waitFor(() => expect(first.result.current.account.isSuccess).toBe(true));
    first.unmount();

    const second = mount(client, "cached");
    act(() => focusManager.setFocused(true));
    await waitFor(() => expect(second.result.current.account.isSuccess).toBe(true));
    expect(getReserves).toHaveBeenCalledOnce();
    expect(getAccountState).toHaveBeenCalledOnce();
  });

  it("onView：挂载与窗口聚焦总回读（Earn 页口径）", async () => {
    const client = createClient();
    const first = mount(client, "onView");
    await waitFor(() => expect(first.result.current.account.isSuccess).toBe(true));
    first.unmount();

    const second = mount(client, "onView");
    await waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(2));
    expect(getReserves).toHaveBeenCalledTimes(2);

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(3));
    expect(getReserves).toHaveBeenCalledTimes(3);
    second.unmount();
  });
});

describe("useEarnInterest", () => {
  it("demand.data 关 ⇒ 不取数；开 ⇒ 读仓储全量利息", async () => {
    const getInterestHistory = vi.fn(() => Promise.resolve([]));
    Object.assign(repository, { getInterestHistory });
    const client = createClient();
    function Wrapper({ children }: { readonly children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    const { result, rerender } = renderHook(
      ({ data }: { readonly data: boolean }) => useEarnInterest(ADDRESS, { data, display: true }),
      { wrapper: Wrapper, initialProps: { data: false } },
    );
    expect(result.current.fetchStatus).toBe("idle");
    expect(getInterestHistory).not.toHaveBeenCalled();

    rerender({ data: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(getInterestHistory).toHaveBeenCalledWith(ADDRESS);
  });
});
