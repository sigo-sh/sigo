// @vitest-environment jsdom
/**
 * useMarkPrices —— 一组 coin 逐个 retain `activeAssetCtx`，返回 coin → markPx（ADR-0152 决策 4）。
 * 串真链路：hook → CoinFeed → PerpsSubscriptionRepository → 真 HyperliquidTransport → FakeSubscriptionClient。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, IDLE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useMarkPrices } from "./useMarkPrices";

function ctx(markPx: string, funding = "0.0001") {
  return {
    dayNtlVlm: "1",
    funding,
    openInterest: "1",
    prevDayPx: "1",
    markPx,
    midPx: markPx,
    oraclePx: markPx,
    premium: null,
  };
}

function makeHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const deps = {
    infoClient: {} as InfoClient,
    ...subscriptionClient.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
  );
  const push = (coin: string, data: ReturnType<typeof ctx>) => {
    act(() => subscriptionClient.push("activeAssetCtx", { coin }, { coin, ctx: data }));
  };
  return { subscriptionClient, wrapper, push };
}

describe("useMarkPrices", () => {
  it("只 retain 传入的 coin（含 HIP-3），拿到各自 markPx", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result } = renderHook(
      () => useMarkPrices(["BTC", "xyz:NVDA"], ACTIVE_MARKET_DATA_DEMAND),
      { wrapper },
    );
    await waitFor(() =>
      expect(subscriptionClient.opened).toEqual(["activeAssetCtx:BTC", "activeAssetCtx:xyz:NVDA"]),
    );

    push("BTC", ctx("65000"));
    push("xyz:NVDA", ctx("180.5"));

    await waitFor(() => expect(result.current.get("xyz:NVDA")).toBe("180.5"));
    expect(result.current.get("BTC")).toBe("65000");
  });

  it("coin 集合变化 → release 被移除的 coin，只为新 coin 开订阅", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { rerender } = renderHook(
      ({ coins }: { coins: ReadonlyArray<string> }) =>
        useMarkPrices(coins, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper, initialProps: { coins: ["BTC", "ETH"] } },
    );
    await waitFor(() => expect(subscriptionClient.opened).toHaveLength(2));

    rerender({ coins: ["ETH", "SOL"] });

    await waitFor(() => expect(subscriptionClient.closed).toEqual(["activeAssetCtx:BTC"]));
    expect(subscriptionClient.opened).toEqual([
      "activeAssetCtx:BTC",
      "activeAssetCtx:ETH",
      "activeAssetCtx:SOL",
    ]);
  });

  it("markPx 不变（只有 funding 等别的字段变）→ Map 同一引用", async () => {
    const { wrapper, push } = makeHarness();
    const { result } = renderHook(() => useMarkPrices(["BTC"], ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    push("BTC", ctx("65000"));
    await waitFor(() => expect(result.current.get("BTC")).toBe("65000"));
    const first = result.current;

    push("BTC", ctx("65000", "0.0002"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(result.current).toBe(first);
  });

  it("失焦释放订阅后回屏：新订阅首帧前先显示上一份 markPx，不闪回缺值（SIGLA-912）", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result, rerender } = renderHook(
      ({ demand }: { demand: typeof ACTIVE_MARKET_DATA_DEMAND }) => useMarkPrices(["BTC"], demand),
      { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    push("BTC", ctx("65000"));
    await waitFor(() => expect(result.current.get("BTC")).toBe("65000"));

    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(subscriptionClient.closed).toEqual(["activeAssetCtx:BTC"]));

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(subscriptionClient.opened).toHaveLength(2));
    expect(result.current.get("BTC")).toBe("65000");

    push("BTC", ctx("66000"));
    await waitFor(() => expect(result.current.get("BTC")).toBe("66000"));
  });

  it("被 sheet 盖满（display=false）时帧只进接收层、不往展示 store 合帧", async () => {
    const { wrapper, push } = makeHarness();
    const { result } = renderHook(
      () => ({
        marks: useMarkPrices(["BTC"], { data: true, display: false }),
        feed: usePerpsRuntime().assetCtx,
      }),
      { wrapper },
    );
    push("BTC", ctx("65000"));

    const received = result.current.feed.receivedFor("BTC");
    await waitFor(() => expect(received.getState().ctx?.markPx).toBe("65000"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    // 无展示消费者时视图读接收层（新挂载的展示方首帧就有值）；盖满的持有者自己不重渲。
    expect(result.current.feed.storeFor("BTC").getState().ctx?.markPx).toBe("65000");
    expect(result.current.marks.get("BTC")).toBeUndefined();
  });

  it("display 来回翻转不退订重订 WS，恢复展示后照常合帧", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result, rerender } = renderHook(
      ({ display }: { display: boolean }) => useMarkPrices(["BTC", "ETH"], { data: true, display }),
      { wrapper, initialProps: { display: true } },
    );
    await waitFor(() => expect(subscriptionClient.opened).toHaveLength(2));

    rerender({ display: false });
    rerender({ display: true });
    rerender({ display: false });
    rerender({ display: true });

    expect(subscriptionClient.opened).toEqual(["activeAssetCtx:BTC", "activeAssetCtx:ETH"]);
    expect(subscriptionClient.closed).toEqual([]);
    push("ETH", ctx("3200"));
    await waitFor(() => expect(result.current.get("ETH")).toBe("3200"));
  });

  it("盖满期间增减 coin：展示持有随同一差集增减，被移除的 coin 退订，恢复后新 coin 照常合帧", async () => {
    const { subscriptionClient, wrapper, push } = makeHarness();
    const { result, rerender, unmount } = renderHook(
      ({ coins, display }: { coins: ReadonlyArray<string>; display: boolean }) =>
        useMarkPrices(coins, { data: true, display }),
      { wrapper, initialProps: { coins: ["BTC", "ETH"], display: true } },
    );
    await waitFor(() => expect(subscriptionClient.opened).toHaveLength(2));

    rerender({ coins: ["BTC", "ETH"], display: false });
    rerender({ coins: ["ETH", "SOL"], display: false });
    await waitFor(() => expect(subscriptionClient.closed).toEqual(["activeAssetCtx:BTC"]));

    rerender({ coins: ["ETH", "SOL"], display: true });
    rerender({ coins: ["SOL"], display: true });
    await waitFor(() =>
      expect(subscriptionClient.closed).toEqual(["activeAssetCtx:BTC", "activeAssetCtx:ETH"]),
    );
    push("SOL", ctx("150"));
    await waitFor(() => expect(result.current.get("SOL")).toBe("150"));

    unmount();
    expect(subscriptionClient.closed).toEqual([
      "activeAssetCtx:BTC",
      "activeAssetCtx:ETH",
      "activeAssetCtx:SOL",
    ]);
    expect(subscriptionClient.opened).toEqual([
      "activeAssetCtx:BTC",
      "activeAssetCtx:ETH",
      "activeAssetCtx:SOL",
    ]);
  });

  it("data=false 不订阅", () => {
    const { subscriptionClient, wrapper } = makeHarness();
    renderHook(() => useMarkPrices(["BTC"], IDLE_MARKET_DATA_DEMAND), { wrapper });
    expect(subscriptionClient.opened).toEqual([]);
  });
});
