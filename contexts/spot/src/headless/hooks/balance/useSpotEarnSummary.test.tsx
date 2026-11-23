// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { useSpotEarnSummary } from "./useSpotEarnSummary";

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

describe("useSpotEarnSummary", () => {
  beforeEach(() => {
    runtime.account.getLendingAccountState.mockReset();
    runtime.account.getLendingSupplyMetadata.mockReset();
    runtime.account.getLendingSupplyMetadata.mockResolvedValue([
      { token: 0, oraclePx: "1" },
      { token: 150, oraclePx: "2311" },
    ]);
  });

  it("发布当前 read identity 的 supplied、borrowed 与 health factor", async () => {
    runtime.account.getLendingAccountState.mockResolvedValue({
      supplies: [{ token: 0, supplyValue: "10.00570775" }],
      borrows: [{ token: 150, basis: "0.1", value: "0.1" }],
      healthFactor: "1.23456",
    });
    const { result } = renderHook(() => useSpotEarnSummary(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.totalSuppliedUsdc?.toFixed()).toBe("10.00570775");
    expect(result.current.totalBorrowedUsdc?.toFixed()).toBe("231.1");
    expect(result.current.healthFactorPercent?.toFixed()).toBe("123.456");
    expect(runtime.account.getLendingAccountState).toHaveBeenCalledWith(FIRST_USER);
  });

  it("read identity 切换时立即隐藏旧值，新请求失败后保持 unknown", async () => {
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
      ({ address }) => useSpotEarnSummary(address, ACTIVE_MARKET_DATA_DEMAND),
      {
        initialProps: { address: FIRST_USER },
        wrapper: createWrapper(),
      },
    );
    await waitFor(() => expect(result.current.totalSuppliedUsdc?.toFixed()).toBe("10"));

    rerender({ address: SECOND_USER });

    expect(result.current.totalSuppliedUsdc).toBeUndefined();
    expect(result.current.totalBorrowedUsdc).toBeUndefined();
    expect(result.current.healthFactorPercent).toBeUndefined();
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("无 read identity 时不发请求，三项均保持 unknown", () => {
    const { result } = renderHook(() => useSpotEarnSummary(undefined, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: createWrapper(),
    });

    expect(result.current.totalSuppliedUsdc).toBeUndefined();
    expect(result.current.totalBorrowedUsdc).toBeUndefined();
    expect(result.current.healthFactorPercent).toBeUndefined();
    expect(result.current.isLoading).toBe(false);
    expect(runtime.account.getLendingAccountState).not.toHaveBeenCalled();
    expect(runtime.account.getLendingSupplyMetadata).not.toHaveBeenCalled();
  });
});
