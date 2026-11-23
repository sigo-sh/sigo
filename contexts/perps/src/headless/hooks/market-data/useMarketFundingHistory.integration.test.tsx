// @vitest-environment jsdom
import type { JSX, PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMarketFundingHistory } from "./useMarketFundingHistory";

const { load } = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ marketFundingHistory: { load }, network: "testnet" }),
}));

function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function wrapperFor(queryClient: QueryClient): (props: PropsWithChildren) => JSX.Element {
  return function Wrapper({ children }: PropsWithChildren): JSX.Element {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("useMarketFundingHistory", () => {
  it("此 query 覆盖全局重试档，非 429 失败只尝试两次且关闭 focus 重拉", async () => {
    load.mockRejectedValue(new Error("Funding unavailable"));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 3 } } });
    const { result } = renderHook(() => useMarketFundingHistory("ETH", "8h"), {
      wrapper: wrapperFor(queryClient),
    });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 2_500 });
    expect(load).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryCache().getAll()[0]?.options).toMatchObject({
      refetchOnWindowFocus: false,
    });
    queryClient.clear();
  });

  it.each([
    { coin: "ETH", range: "1h" as const },
    { coin: "BTC", range: "8h" as const },
  ])("切至 $coin/$range 取消旧请求，迟到结果不写缓存", async (next) => {
    const signals: AbortSignal[] = [];
    let resolveOld: ((rows: []) => void) | undefined;
    load
      .mockImplementationOnce((_coin, _range, signal: AbortSignal) => {
        signals.push(signal);
        return new Promise<[]>((resolve) => {
          resolveOld = resolve;
        });
      })
      .mockResolvedValue([]);
    const queryClient = createQueryClient();
    const { result, rerender } = renderHook(
      ({ coin, range }: { coin: string; range: "1h" | "8h" }) =>
        useMarketFundingHistory(coin, range),
      { initialProps: { coin: "ETH", range: "8h" }, wrapper: wrapperFor(queryClient) },
    );

    expect(signals[0]).toBeInstanceOf(AbortSignal);
    rerender(next);
    expect(signals[0]?.aborted).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual([]));
    await act(async () => {
      resolveOld?.([]);
    });
    expect(
      queryClient.getQueryData(["perps", "marketFundingHistory", "testnet", "ETH", "8h"]),
    ).toBeUndefined();
    queryClient.clear();
  });

  it("按 network、market 与 range 隔离完整 series，并在切回时复用缓存", async () => {
    const eightHourSeries = [
      { time: 1, fundingRate: new BigNumber("0.1"), cumulativeFundingRate: new BigNumber("0.1") },
    ];
    const oneHourSeries = [
      { time: 2, fundingRate: new BigNumber("0.2"), cumulativeFundingRate: new BigNumber("0.2") },
    ];
    const btcSeries = [
      { time: 3, fundingRate: new BigNumber("0.3"), cumulativeFundingRate: new BigNumber("0.3") },
    ];
    load
      .mockResolvedValueOnce(eightHourSeries)
      .mockResolvedValueOnce(oneHourSeries)
      .mockResolvedValueOnce(btcSeries);
    const queryClient = createQueryClient();

    type Props = { coin: string; range: "1h" | "8h" };
    const { result, rerender } = renderHook(
      ({ coin, range }: { coin: string; range: "1h" | "8h" }) =>
        useMarketFundingHistory(coin, range),
      {
        initialProps: { coin: "ETH", range: "8h" } as Props,
        wrapper: wrapperFor(queryClient),
      },
    );

    await waitFor(() => expect(result.current.data).toBe(eightHourSeries));
    rerender({ coin: "ETH", range: "1h" });
    await waitFor(() => expect(result.current.data).toBe(oneHourSeries));
    rerender({ coin: "BTC", range: "1h" });
    await waitFor(() => expect(result.current.data).toBe(btcSeries));
    rerender({ coin: "ETH", range: "8h" });
    await waitFor(() => expect(result.current.data).toBe(eightHourSeries));

    expect(load).toHaveBeenNthCalledWith(1, "ETH", "8h", expect.any(AbortSignal));
    expect(load).toHaveBeenNthCalledWith(2, "ETH", "1h", expect.any(AbortSignal));
    expect(load).toHaveBeenNthCalledWith(3, "BTC", "1h", expect.any(AbortSignal));
    expect(load).toHaveBeenCalledTimes(3);
  });
});
