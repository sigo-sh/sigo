// @vitest-environment jsdom
import type { JSX, PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useCancelAllOrders } from "./useCancelAllOrders";
import { useCancelOrder } from "./useCancelOrder";
import { useExchangeBundle } from "./useExchangeRepo";

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => ({}),
}));
vi.mock("./useExchangeRepo", () => ({
  useExchangeBundle: vi.fn(),
}));

const useExchangeBundleMock = vi.mocked(useExchangeBundle);

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function wrapperFor(qc: QueryClient): (props: PropsWithChildren) => JSX.Element {
  return function Wrapper({ children }: PropsWithChildren): JSX.Element {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

// 回读门（读名 → feed 回读）另有自己的测试；这里只看撤单落地后要求回读哪个读。
const refreshReads = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("../account/usePerpsAccountRefresh", () => ({
  useRefreshPerpsAccounts: () => refreshReads,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useCancelOrder", () => {
  it("单笔撤单失败后也刷新 openOrders", async () => {
    const repo = {
      cancelOrder: vi.fn().mockRejectedValue(new Error("HL reject")),
    };
    const qc = createQueryClient();
    useExchangeBundleMock.mockReturnValue({
      repo,
      writer: {},
    } as unknown as ReturnType<typeof useExchangeBundle>);

    const { result } = renderHook(() => useCancelOrder(), {
      wrapper: wrapperFor(qc),
    });

    await expect(result.current.mutateAsync({ market, oid: 21 })).rejects.toThrow("HL reject");

    await waitFor(() => {
      expect(refreshReads).toHaveBeenCalledWith(["openOrders"]);
    });
  });

  it("批量撤单失败后也刷新 openOrders", async () => {
    const repo = {
      cancelOrders: vi.fn().mockRejectedValue(new Error("batch reject")),
    };
    const qc = createQueryClient();
    useExchangeBundleMock.mockReturnValue({
      repo,
      writer: {},
    } as unknown as ReturnType<typeof useExchangeBundle>);

    const { result } = renderHook(() => useCancelAllOrders(), {
      wrapper: wrapperFor(qc),
    });

    await expect(result.current.mutateAsync({ specs: [{ market, oid: 21 }] })).rejects.toThrow(
      "batch reject",
    );

    await waitFor(() => {
      expect(refreshReads).toHaveBeenCalledWith(["openOrders"]);
    });
  });
});
