// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { useSpotEarnBalance } from "./useSpotEarnBalance";

const FIRST_USER = "0x1111111111111111111111111111111111111111" as Address;
const SECOND_USER = "0x2222222222222222222222222222222222222222" as Address;

const runtime = vi.hoisted(() => ({
  account: {
    getLendingAccountState: vi.fn(),
    getLendingSupplyMetadata: vi.fn(),
  },
}));

vi.mock("../../providers/spotRuntimeSlot", () => ({
  useSpotRuntime: () => runtime,
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function QueryWrapper({ children }: { readonly children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe("useSpotEarnBalance", () => {
  beforeEach(() => {
    runtime.account.getLendingAccountState.mockReset();
    runtime.account.getLendingSupplyMetadata.mockReset();
    runtime.account.getLendingSupplyMetadata.mockResolvedValue([{ token: 0, oraclePx: "1" }]);
  });

  it("发布当前 read identity 的权威 Earn USDC 值", async () => {
    runtime.account.getLendingAccountState.mockResolvedValue({
      supplies: [{ token: 0, supplyValue: "10.00569891" }],
      borrows: [],
      healthFactor: null,
    });
    const { result } = renderHook(() => useSpotEarnBalance(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.balanceUsdc?.toFixed()).toBe("10.00569891"));
    expect(runtime.account.getLendingAccountState).toHaveBeenCalledWith(FIRST_USER);
    expect(result.current.isError).toBe(false);
  });

  it("read identity 切换后不沿用上一钱包值，且新请求失败时保持 unknown", async () => {
    runtime.account.getLendingAccountState.mockImplementation((address: Address) => {
      if (address === FIRST_USER) {
        return Promise.resolve({
          supplies: [{ token: 0, supplyValue: "10" }],
          borrows: [],
          healthFactor: null,
        });
      }
      return Promise.reject(new Error("borrow/lend unavailable"));
    });
    const { result, rerender } = renderHook(
      ({ address }) => useSpotEarnBalance(address, ACTIVE_MARKET_DATA_DEMAND),
      {
        initialProps: { address: FIRST_USER },
        wrapper: createWrapper(),
      },
    );
    await waitFor(() => expect(result.current.balanceUsdc?.toFixed()).toBe("10"));

    rerender({ address: SECOND_USER });

    expect(result.current.balanceUsdc).toBeUndefined();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.balanceUsdc).toBeUndefined();
  });

  it("无 read identity 时不发请求并保持 unknown", () => {
    const { result } = renderHook(() => useSpotEarnBalance(undefined, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: createWrapper(),
    });

    expect(result.current.balanceUsdc).toBeUndefined();
    expect(result.current.isLoading).toBe(false);
    expect(runtime.account.getLendingAccountState).not.toHaveBeenCalled();
  });
});
