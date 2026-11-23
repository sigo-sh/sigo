// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import {
  projectOutcomeBrowseMarkets,
  type OutcomeMarketDataDto,
  type OutcomeMetaDto,
} from "../../infrastructure/outcomeUniverseDto";
import { OutcomeRuntimeProvider } from "../providers/OutcomeRuntimeProvider";
import { useOutcomeCatalog } from "./useOutcomeCatalog";
import { outcomeMidsOf, useOutcomeUniverse } from "./useOutcomeUniverse";

const OUTCOME_META = {
  outcomes: [
    {
      outcome: 1,
      name: "BTC above 100k",
      description: "",
      sideSpecs: [{ name: "Yes" }, { name: "No" }],
    },
  ],
  questions: [],
};

function setup(infoClient: InfoClient, network: "mainnet" | "testnet" = "mainnet") {
  const subscriptionClient = new FakeSubscriptionClient();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <OutcomeRuntimeProvider
        deps={{
          infoClient,
          ...subscriptionClient.realtime(),
          network,
          orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
          isOnline: () => true,
        }}
      >
        {children}
      </OutcomeRuntimeProvider>
    </QueryClientProvider>
  );
  return { queryClient, subscriptionClient, wrapper };
}

describe("useOutcomeCatalog", () => {
  it("只读 meta：名单就位且不打开 spotAssetCtxs / allMids 订阅", async () => {
    const infoClient = { outcomeMeta: async () => OUTCOME_META } as unknown as InfoClient;
    const { subscriptionClient, wrapper } = setup(infoClient);

    const { result } = renderHook(() => useOutcomeCatalog(ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.markets[0]?.name).toBe("BTC above 100k");
    expect(result.current.markets[0]?.slots[0]?.yesChance).toBeUndefined();
    expect(subscriptionClient.opened).toEqual([]);
  });
});

describe("useOutcomeUniverse", () => {
  it("mainnet 同样拉取 outcome universe（HIP-4 已上 mainnet，不按网络闸掉），实时市场数据走 WS", async () => {
    const outcomeMeta = vi.fn(async () => OUTCOME_META);
    const infoClient = { outcomeMeta } as unknown as InfoClient;
    const { queryClient, subscriptionClient, wrapper } = setup(infoClient);

    const { result } = renderHook(() => useOutcomeUniverse(ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(outcomeMeta).toHaveBeenCalledOnce();
    expect(result.current.markets).toHaveLength(1);
    // live 未到：量 / 概率为未知，不是 0（SIGLA-1360 延续 SIGLA-1153 的语义）。
    expect(result.current.isMarketDataReady).toBe(false);
    expect(result.current.markets[0]?.slots[0]?.yesChance).toBeUndefined();

    // SIGLA-1360：marketData 不再是 React Query，改走 outcome runtime 的 ctxsFeed / midsFeed。
    const cache = queryClient.getQueryCache();
    expect(cache.getAll()).toHaveLength(1);
    expect(cache.find({ queryKey: ["outcome", "meta", "mainnet"] })).toBeDefined();

    await waitFor(() =>
      expect(subscriptionClient.opened).toEqual(
        expect.arrayContaining(["spotAssetCtxs", "allMids"]),
      ),
    );
    act(() => {
      subscriptionClient.push("spotAssetCtxs", undefined, [
        { coin: "#10", markPx: "0.4", dayNtlVlm: "100", circulatingSupply: "1000" },
        { coin: "#11", markPx: "0.6", dayNtlVlm: "50", circulatingSupply: "1000" },
        { coin: "@1", markPx: "5", dayNtlVlm: "9", circulatingSupply: "9" },
      ]);
      subscriptionClient.push("allMids", undefined, {
        mids: { "#10": "0.41", "#11": "0.59", BTC: "70000" },
      });
    });

    await waitFor(() => expect(result.current.isMarketDataReady).toBe(true));
    const [market] = result.current.markets;
    expect(market?.slots[0]?.yesChance?.isEqualTo("0.4")).toBe(true);
    // 估值 mark 读 spotAssetCtx markPx（"0.4"），下单参考 mid 读 allMids（"0.41"）——
    // 两者故意设不同值，证伪此前误把 allMids 接成估值 mark 的 bug（SIGLA-1449）。
    expect(market?.slots[0]?.yesMarkPx).toBe("0.4");
    expect(market?.slots[0]?.yesOrderMidPx).toBe("0.41");
    expect(market?.slots[0]?.volume24h?.isEqualTo("100")).toBe(true);
  });

  it("outcomeMidsOf 只留 outcome coin（`#n`），非 outcome coin 变化时取子集内容不变 → useShallow 保持引用（SIGLA-1360 AC：非 outcome coin 的 mids 变化不触发卡片表重投影）", () => {
    const before = outcomeMidsOf({ "#10": "0.41", "#11": "0.59", BTC: "70000", "@1": "5" });
    expect(before).toEqual({ "#10": "0.41", "#11": "0.59" });

    const after = outcomeMidsOf({ "#10": "0.41", "#11": "0.59", BTC: "70001", "@1": "6" });
    expect(after).toEqual(before);
  });

  it("冷启：meta 已到、live 未到 → 有行有标题，量 / OI / 概率为未知（undefined）而非 0", async () => {
    const infoClient = { outcomeMeta: async () => OUTCOME_META } as unknown as InfoClient;
    const { wrapper } = setup(infoClient, "testnet");

    const { result } = renderHook(() => useOutcomeUniverse(ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.isMarketDataReady).toBe(false);
    expect(result.current.isMarketDataLoading).toBe(true);
    const [market] = result.current.markets;
    expect(market?.name).toBe("BTC above 100k");
    expect(market?.openInterest).toBeUndefined();
    expect(market?.slots[0]?.volume24h).toBeUndefined();
    expect(market?.slots[0]?.noVolume24h).toBeUndefined();
    expect(market?.slots[0]?.yesChance).toBeUndefined();
    expect(market?.slots[0]?.yesMarkPx).toBeUndefined();
  });

  it("live 轮询换新只重建叠加层：meta 引用不变时静态字段引用复用", async () => {
    const meta = {
      meta: OUTCOME_META,
      templates: [],
      perpCategories: [],
    } as unknown as OutcomeMetaDto;
    const live1: OutcomeMarketDataDto = { mids: {}, assetCtxs: [] };
    const live2: OutcomeMarketDataDto = { mids: {}, assetCtxs: [] };

    const unknown = projectOutcomeBrowseMarkets(meta);
    const first = projectOutcomeBrowseMarkets(meta, live1);
    const second = projectOutcomeBrowseMarkets(meta, live2);

    expect(projectOutcomeBrowseMarkets(meta)).toBe(unknown);
    expect(projectOutcomeBrowseMarkets(meta, live1)).toBe(first);
    expect(second).not.toBe(first);
    expect(second[0]?.settlementDetails).toBe(first[0]?.settlementDetails);
  });

  it("失败后 refetchInterval 重试期间保持错误态，不回退到加载态（SIGLA-1359）", async () => {
    let resolveSecondAttempt: (() => void) | undefined;
    let callCount = 0;
    const outcomeMeta = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error("network down");
      }
      await new Promise<void>((resolve) => {
        resolveSecondAttempt = resolve;
      });
      return { outcomes: [], questions: [] };
    });
    const infoClient = { outcomeMeta } as unknown as InfoClient;
    const subscriptionClient = new FakeSubscriptionClient();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <OutcomeRuntimeProvider
          deps={{
            infoClient,
            ...subscriptionClient.realtime(),
            network: "mainnet",
            orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
            isOnline: () => true,
          }}
        >
          {children}
        </OutcomeRuntimeProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(() => useOutcomeUniverse(ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);

    // 模拟 refetchInterval 触发下一轮重试：RQ v5 在 data 仍为 undefined 时会把 status 重置回
    // "pending"，但错误态必须在这轮重试落定前保持稳定，不能回退成加载态（根因见 hook 内注释）。
    void result.current.refetch();
    await waitFor(() => expect(outcomeMeta).toHaveBeenCalledTimes(2));
    expect(result.current.isError).toBe(true);
    expect(result.current.isLoading).toBe(false);

    resolveSecondAttempt?.();
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.isError).toBe(false);
  });

  it("展示需求翻转（被盖满屏 sheet 遮住再露出）不退订重订 ctxs / mids（SIGLA-1444，ADR-0115）", async () => {
    const outcomeMeta = vi.fn(async () => OUTCOME_META);
    const { subscriptionClient, wrapper } = setup({ outcomeMeta } as unknown as InfoClient);
    const { rerender } = renderHook(
      ({ demand }: { demand: MarketDataDemand }) => useOutcomeUniverse(demand),
      { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await waitFor(() =>
      expect(subscriptionClient.opened).toEqual(
        expect.arrayContaining(["spotAssetCtxs", "allMids"]),
      ),
    );

    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await act(async () => {
      await Promise.resolve();
    });

    expect(subscriptionClient.closed).toEqual([]);
  });
});
