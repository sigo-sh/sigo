// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { useAllPerpMarkets } from "../market-data/useMarketMid";
import { usePerpsAccountRisk } from "./usePerpsAccountRisk";

const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824" as const;

/** `perpDexs` 的三种形态：名单齐 / 限流挂掉 / 同序断裂（少了 index 1 的槽位）。 */
type DexRoster = "complete" | "rejected" | "truncated";

function makeHarness(roster: DexRoster = "complete") {
  const subscriptionClient = new FakeSubscriptionClient();
  const allPerpMetas = vi.fn().mockResolvedValue([
    { collateralToken: 0, universe: [], marginTables: [] },
    { collateralToken: 5, universe: [], marginTables: [] },
  ]);
  const perpDexs = vi.fn();
  if (roster === "rejected") perpDexs.mockRejectedValue(new Error("429 Too Many Requests"));
  else perpDexs.mockResolvedValue(roster === "truncated" ? [null] : [null, { name: "xyz" }]);
  const infoClient = { allPerpMetas, perpDexs } as unknown as InfoClient;
  const deps = {
    infoClient,
    ...subscriptionClient.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    </QueryClientProvider>
  );
  return { subscriptionClient, wrapper, allPerpMetas, perpDexs };
}

function clearinghouseState(accountValue: string) {
  return {
    marginSummary: { accountValue, totalNtlPos: "3" },
    crossMarginSummary: { accountValue, totalNtlPos: "2" },
    crossMaintenanceMarginUsed: "0.2",
    withdrawable: "0",
    assetPositions: [],
  };
}

describe("usePerpsAccountRisk", () => {
  it("把 deterministic all-DEX frame 与 collateral metadata 合成 Published Language", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() =>
      expect(subscriptionClient.opened).toContain(`allDexsClearinghouseState:${ADDRESS}`),
    );
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        {
          user: ADDRESS,
          clearinghouseStates: [
            ["", clearinghouseState("10")],
            ["xyz", clearinghouseState("20")],
          ],
        },
      );
    });

    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(result.current.data?.map(({ dex, collateralToken }) => [dex, collateralToken])).toEqual([
      ["", 0],
      ["xyz", 5],
    ]);
    expect(result.current.data?.[1]?.marginSummary.accountValue.toFixed()).toBe("20");
  });

  it("全量帧缺少 metadata 中已知 DEX 时不发布主 DEX 的部分聚合", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() =>
      expect(subscriptionClient.opened).toContain(`allDexsClearinghouseState:${ADDRESS}`),
    );
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        {
          user: ADDRESS,
          clearinghouseStates: [["", clearinghouseState("10")]],
        },
      );
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toBeUndefined();
  });

  it("perpDexs 挂掉时不发布任何聚合——即使主 DEX 的风险帧已到达（fail-closed）", async () => {
    const { subscriptionClient, wrapper } = makeHarness("rejected");
    const { result } = renderHook(() => usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() =>
      expect(subscriptionClient.opened).toContain(`allDexsClearinghouseState:${ADDRESS}`),
    );
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        { user: ADDRESS, clearinghouseStates: [["", clearinghouseState("10")]] },
      );
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(false);
  });

  it("同序断裂时同样不发布——残缺 map 的 keys 不能当成「名单齐了」", async () => {
    const { subscriptionClient, wrapper } = makeHarness("truncated");
    const { result } = renderHook(() => usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() =>
      expect(subscriptionClient.opened).toContain(`allDexsClearinghouseState:${ADDRESS}`),
    );
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        { user: ADDRESS, clearinghouseStates: [["", clearinghouseState("10")]] },
      );
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(false);
  });

  it("风险字段没变的新帧不重渲；同地址两个订阅者交出同一个 data（SIGLA-909）", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return {
          a: usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND),
          b: usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND),
        };
      },
      { wrapper },
    );
    // `oid` 不是解码器读的字段——专供本测试制造「无关字段在动」的噪音，不占用任何风险切片输入。
    const push = (irrelevantNoise: string) =>
      act(() => {
        subscriptionClient.push(
          "allDexsClearinghouseState",
          { user: ADDRESS },
          {
            user: ADDRESS,
            clearinghouseStates: [
              ["", { ...clearinghouseState("10"), oid: irrelevantNoise }],
              ["xyz", clearinghouseState("20")],
            ],
          },
        );
      });

    await waitFor(() =>
      expect(subscriptionClient.opened).toContain(`allDexsClearinghouseState:${ADDRESS}`),
    );
    push("0");
    await waitFor(() => expect(result.current.a.data).toHaveLength(2));
    expect(result.current.b.data).toBe(result.current.a.data);

    const settled = renders;
    const data = result.current.a.data;
    push("1");
    expect(renders).toBe(settled);
    expect(result.current.a.data).toBe(data);
  });

  it("与市场投影共用一次取数：同一个 QueryClient 下 allPerpMetas / perpDexs 各只请求一次", async () => {
    const { wrapper, allPerpMetas, perpDexs } = makeHarness();
    const { result } = renderHook(
      () => ({
        markets: useAllPerpMarkets(),
        risk: usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.markets.isLoading).toBe(false));
    expect(allPerpMetas).toHaveBeenCalledTimes(1);
    expect(perpDexs).toHaveBeenCalledTimes(1);
  });
});
