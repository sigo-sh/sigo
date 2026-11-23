// @vitest-environment jsdom
/**
 * useAllAssetCtxs —— WS `allDexsAssetCtxs` 单订阅 × `allPerpMetas` universe 按下标 join（ADR-0152）。
 *
 * 按 ADR-0051 串真链路：hook → CoinFeed → PerpsSubscriptionRepository → 真 HyperliquidTransport
 * → FakeSubscriptionClient，multiverse 走真 PerpsInfoRepository + 假 InfoClient。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { ALL_ASSET_CTXS_KEY } from "../../../infrastructure/realtime/marketDataFeeds";
import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useAllAssetCtxs } from "./useAllAssetCtxs";

function wireCtx(markPx: string) {
  return {
    funding: "0.0000125",
    openInterest: "100",
    prevDayPx: "1",
    dayNtlVlm: "1000",
    premium: "0.0001",
    oraclePx: markPx,
    markPx,
    midPx: markPx,
    impactPxs: [markPx, markPx],
    dayBaseVlm: "10",
  };
}

function frame(btc: string, eth: string, nvda: string) {
  return {
    ctxs: [
      ["", [wireCtx(btc), wireCtx(eth)]],
      ["xyz", [wireCtx(nvda)]],
    ],
  };
}

function allPerpMetasWire(xyzCoins: ReadonlyArray<string>) {
  return [
    {
      collateralToken: 0,
      universe: [
        { name: "BTC", szDecimals: 5, maxLeverage: 40 },
        { name: "ETH", szDecimals: 4, maxLeverage: 25 },
      ],
    },
    {
      collateralToken: 0,
      universe: xyzCoins.map((name) => ({ name, szDecimals: 3, maxLeverage: 20 })),
    },
  ];
}

/** xyz 新上一个币：WS 帧已是 2 条，universe 缓存还是 1 条。 */
function xyzListedFrame(nvda = "180") {
  return {
    ctxs: [
      ["", [wireCtx("65000"), wireCtx("3200")]],
      ["xyz", [wireCtx(nvda), wireCtx("99")]],
    ],
  };
}

function makeHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const allPerpMetas = vi.fn().mockResolvedValue(allPerpMetasWire(["xyz:NVDA"]));
  const perpDexs = vi.fn().mockResolvedValue([null, { name: "xyz" }]);
  const deps = {
    infoClient: { allPerpMetas, perpDexs } as unknown as InfoClient,
    ...subscriptionClient.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    </QueryClientProvider>
  );
  const push = (data: unknown) => {
    act(() => subscriptionClient.push("allDexsAssetCtxs", undefined, data));
  };
  return { subscriptionClient, allPerpMetas, wrapper, push };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useAllAssetCtxs", () => {
  it("只开一个 allDexsAssetCtxs 订阅（多个消费方共用），join 出全部 dex 含 HIP-3", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result } = renderHook(
      () => [
        useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND),
        useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND),
      ],
      { wrapper },
    );
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["allDexsAssetCtxs"]));

    push(frame("65000", "3200", "180"));

    await waitFor(() => expect(result.current[0]?.get("xyz:NVDA")?.markPx).toBe("180"));
    expect([...(result.current[0]?.keys() ?? [])]).toEqual(["BTC", "ETH", "xyz:NVDA"]);
    expect(subscriptionClient.opened).toEqual(["allDexsAssetCtxs"]);
  });

  it("帧内容不变 → Map 同一引用；只有一个 coin 变化 → 只有它的 AssetCtx 换新", async () => {
    const { wrapper, push } = makeHarness();
    const { result } = renderHook(() => useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    push(frame("65000", "3200", "180"));
    await waitFor(() => expect(result.current.size).toBe(3));
    const first = result.current;

    push(frame("65000", "3200", "180"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(result.current).toBe(first);

    push(frame("65000", "3201", "180"));
    await waitFor(() => expect(result.current.get("ETH")?.markPx).toBe("3201"));
    expect(result.current).not.toBe(first);
    expect(result.current.get("BTC")).toBe(first.get("BTC"));
    expect(result.current.get("xyz:NVDA")).toBe(first.get("xyz:NVDA"));
  });

  it("某 dex 长度错位 → 丢弃该 dex，其余照常，并 invalidate multiverse 重取 allPerpMetas", async () => {
    const { wrapper, push, allPerpMetas } = makeHarness();
    const { result } = renderHook(() => useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(1));

    push({
      ctxs: [
        ["", [wireCtx("65000"), wireCtx("3200")]],
        ["xyz", [wireCtx("180"), wireCtx("99")]],
      ],
    });

    await waitFor(() => expect(result.current.get("BTC")?.markPx).toBe("65000"));
    expect(result.current.has("xyz:NVDA")).toBe(false);
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(2));
  });

  it("错位持续：重取仍回旧表也按退避继续重取，补齐后该 dex 出行、不再重取", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { wrapper, push, allPerpMetas } = makeHarness();
    const { result } = renderHook(() => useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(1));

    push(xyzListedFrame("180"));
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(2));
    // 同一错位集合的后续帧不逐帧重取
    push(xyzListedFrame("181"));
    push(xyzListedFrame("182"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(allPerpMetas).toHaveBeenCalledTimes(2);

    // 第一次重取仍回旧表 → 退避到点再取
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(3));
    expect(result.current.has("xyz:NVDA")).toBe(false);

    allPerpMetas.mockResolvedValue(allPerpMetasWire(["xyz:NVDA", "xyz:AAPL"]));
    await vi.advanceTimersByTimeAsync(10_000);
    await waitFor(() => expect(result.current.get("xyz:AAPL")?.markPx).toBe("99"));
    expect(result.current.get("xyz:NVDA")?.markPx).toBe("182");

    const settled = allPerpMetas.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(allPerpMetas).toHaveBeenCalledTimes(settled);
  });

  it("错位集合变化 → 按新集合立即重取、退避从最短间隔重新开始", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { wrapper, push, allPerpMetas } = makeHarness();
    renderHook(() => useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(1));

    push(xyzListedFrame());
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(3));

    // 主 DEX 也上新币：错位集合变成 ["", "xyz"]
    push({
      ctxs: [
        ["", [wireCtx("65000"), wireCtx("3200"), wireCtx("1")]],
        ["xyz", [wireCtx("180"), wireCtx("99")]],
      ],
    });
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(4));
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(5));
  });

  it("错位期间 multiverse 重取失败 → 继续按退避重试", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { wrapper, push, allPerpMetas } = makeHarness();
    const { result } = renderHook(() => useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(1));

    allPerpMetas.mockRejectedValue(new Error("network"));
    push(xyzListedFrame());
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(3));

    allPerpMetas.mockResolvedValue(allPerpMetasWire(["xyz:NVDA", "xyz:AAPL"]));
    await vi.advanceTimersByTimeAsync(10_000);
    await waitFor(() => expect(result.current.get("xyz:AAPL")?.markPx).toBe("99"));
  });

  it("失焦（data=false）或卸载后不再重取", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { wrapper, push, allPerpMetas } = makeHarness();
    const { rerender, unmount } = renderHook(
      ({ demand }: { demand: MarketDataDemand }) => useAllAssetCtxs(demand),
      { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(1));
    push(xyzListedFrame());
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(2));

    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(allPerpMetas).toHaveBeenCalledTimes(2);

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(allPerpMetas).toHaveBeenCalledTimes(3));
    unmount();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(allPerpMetas).toHaveBeenCalledTimes(3);
  });

  it("失焦（data=false）即退订，仍显示最后一份快照；回前台先有快照再等新帧", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result, rerender } = renderHook(
      ({ demand }: { demand: MarketDataDemand }) => useAllAssetCtxs(demand),
      { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    push(frame("65000", "3200", "180"));
    await waitFor(() => expect(result.current.size).toBe(3));
    const snapshot = result.current;

    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(subscriptionClient.closed).toEqual(["allDexsAssetCtxs"]));
    expect(result.current).toBe(snapshot);

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(result.current).toBe(snapshot);
    await waitFor(() =>
      expect(subscriptionClient.opened).toEqual(["allDexsAssetCtxs", "allDexsAssetCtxs"]),
    );
  });

  it("被 sheet 盖满（display=false）时帧只进接收层、不往展示 store 合帧", async () => {
    const { wrapper, push } = makeHarness();
    const { result } = renderHook(
      () => ({
        ctxs: useAllAssetCtxs({ data: true, display: false }),
        feed: usePerpsRuntime().allAssetCtxs,
      }),
      { wrapper },
    );
    push(frame("65000", "3200", "180"));

    const received = result.current.feed.receivedFor(ALL_ASSET_CTXS_KEY);
    await waitFor(() => expect(received.getState().frame).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 40));
    // 无展示消费者时视图读接收层（新挂载的展示方首帧就有值）；盖满的持有者自己不重渲。
    expect(result.current.feed.storeFor(ALL_ASSET_CTXS_KEY).getState().frame).toBe(
      received.getState().frame,
    );
    expect(result.current.ctxs.size).toBe(0);
  });

  it("display 来回翻转不退订重订 WS，恢复展示后照常合帧", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result, rerender } = renderHook(
      ({ display }: { display: boolean }) => useAllAssetCtxs({ data: true, display }),
      { wrapper, initialProps: { display: true } },
    );
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["allDexsAssetCtxs"]));

    rerender({ display: false });
    rerender({ display: true });
    rerender({ display: false });
    rerender({ display: true });

    expect(subscriptionClient.opened).toEqual(["allDexsAssetCtxs"]);
    expect(subscriptionClient.closed).toEqual([]);
    push(frame("65000", "3200", "180"));
    await waitFor(() => expect(result.current.get("BTC")?.markPx).toBe("65000"));
  });

  it("data=false 起步不订阅", () => {
    const { subscriptionClient, wrapper } = makeHarness();
    renderHook(() => useAllAssetCtxs(IDLE_MARKET_DATA_DEMAND), { wrapper });
    expect(subscriptionClient.opened).toEqual([]);
  });
});
