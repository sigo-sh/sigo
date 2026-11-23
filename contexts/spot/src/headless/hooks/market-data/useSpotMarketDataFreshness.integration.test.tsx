// @vitest-environment jsdom
/**
 * spot 行情新鲜度读口（SIG-182，ADR-0324）：真 transport + 真 feed + 真 hook，替身只在 SDK 层。
 * 周期 channel `activeSpotAssetCtx` 登记 2s ⇒ 4.8s 无帧转 stale；连接离线转 lost。
 */
import type { ReactNode } from "react";
import { WebSocketRequestError, type InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, CoinFeed } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotAssetCtx } from "./useSpotAssetCtx";
import { useSpotAssetCtxFreshness, useSpotAssetCtxsFreshness } from "./useSpotMarketDataFreshness";

function marketOf(wsCoin: string, assetIndex: number): SpotMarket {
  return new SpotMarket({
    name: wsCoin,
    tokenIdx: assetIndex,
    assetIndex,
    wsCoin,
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: `0x${assetIndex}`,
    isCanonical: true,
    isStrict: true,
  });
}

const PURR = marketOf("PURR/USDC", 0);
const HYPE = marketOf("@107", 107);

function ctxFrame(coin: string, markPx: string) {
  return {
    coin,
    ctx: { coin, markPx, midPx: markPx, prevDayPx: "1", dayNtlVlm: "1", circulatingSupply: "1" },
  };
}

function makeHarness() {
  const sdk = new FakeSubscriptionClient();
  let online = true;
  const deps = {
    infoClient: {} as InfoClient,
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => online,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
  );
  return { sdk, wrapper, setOnline: (value: boolean) => (online = value) };
}

async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("spot 行情新鲜度（SIG-182）", () => {
  it("帧到 fresh；超时无帧 stale 且数据停在末帧；帧恢复即 fresh", async () => {
    const { sdk, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        ctx: useSpotAssetCtx(PURR, ACTIVE_MARKET_DATA_DEMAND),
        freshness: useSpotAssetCtxFreshness(PURR.wsCoin),
      }),
      { wrapper },
    );
    await tick(0);
    act(() => sdk.push("activeSpotAssetCtx", { coin: "PURR/USDC" }, ctxFrame("PURR/USDC", "4.5")));
    expect(result.current.freshness).toBe("fresh");

    await tick(6_000);
    expect(result.current.freshness).toBe("stale");
    expect(result.current.ctx?.markPx).toBe("4.5");

    act(() => sdk.push("activeSpotAssetCtx", { coin: "PURR/USDC" }, ctxFrame("PURR/USDC", "4.6")));
    expect(result.current.freshness).toBe("fresh");
  });

  it("coin 为 undefined 恒 fresh（没有数据可陈旧）", async () => {
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useSpotAssetCtxFreshness(undefined), { wrapper });
    await tick(60_000);
    expect(result.current).toBe("fresh");
  });

  it("coin 为 undefined 不向 feed 要源（不为空 key 建永不释放的源）；coin 就位后照常读", async () => {
    const { sdk, wrapper } = makeHarness();
    // 在首帧 render 前挂在原型上：React Compiler 会记忆同参调用，事后挂实例 spy 抓不到。
    const freshnessFor = vi.spyOn(CoinFeed.prototype, "freshnessFor");
    try {
      const { result, rerender } = renderHook(
        ({ market }: { market: SpotMarket | undefined }) => ({
          ctx: useSpotAssetCtx(market ?? null, ACTIVE_MARKET_DATA_DEMAND),
          freshness: useSpotAssetCtxFreshness(market?.wsCoin),
        }),
        { wrapper, initialProps: { market: undefined as SpotMarket | undefined } },
      );
      await tick(0);
      expect(freshnessFor).not.toHaveBeenCalledWith("");
      expect(result.current.freshness).toBe("fresh");

      rerender({ market: PURR });
      await tick(0);
      expect(freshnessFor).toHaveBeenCalledWith("PURR/USDC");
      act(() =>
        sdk.push("activeSpotAssetCtx", { coin: "PURR/USDC" }, ctxFrame("PURR/USDC", "4.5")),
      );
      await tick(6_000);
      expect(result.current.freshness).toBe("stale");
    } finally {
      freshnessFor.mockRestore();
    }
  });

  it("切 coin 后读新 coin 自己的 channel：旧 coin 断流不拖累新 coin", async () => {
    const { sdk, wrapper } = makeHarness();
    const { result, rerender } = renderHook(
      ({ market }: { market: SpotMarket }) => ({
        ctx: useSpotAssetCtx(market, ACTIVE_MARKET_DATA_DEMAND),
        freshness: useSpotAssetCtxFreshness(market.wsCoin),
      }),
      { wrapper, initialProps: { market: PURR } },
    );
    await tick(0);
    act(() => sdk.push("activeSpotAssetCtx", { coin: "PURR/USDC" }, ctxFrame("PURR/USDC", "4.5")));
    await tick(6_000);
    expect(result.current.freshness).toBe("stale");

    rerender({ market: HYPE });
    await tick(0);
    expect(sdk.activeKeys()).toContain("activeSpotAssetCtx:@107");
    act(() => sdk.push("activeSpotAssetCtx", { coin: "@107" }, ctxFrame("@107", "30")));
    await tick(50);
    expect(result.current.freshness).toBe("fresh");
    expect(result.current.ctx?.markPx).toBe("30");
  });

  it("订阅被 SDK 非瞬时丢弃 ⇒ lost；", async () => {
    const { sdk, wrapper } = makeHarness();
    const { result } = renderHook(
      () => {
        useSpotAssetCtx(PURR, ACTIVE_MARKET_DATA_DEMAND);
        return useSpotAssetCtxFreshness(PURR.wsCoin);
      },
      { wrapper },
    );
    await tick(0);
    act(() => sdk.push("activeSpotAssetCtx", { coin: "PURR/USDC" }, ctxFrame("PURR/USDC", "4.5")));
    expect(result.current).toBe("fresh");

    act(() =>
      sdk.failConfirmed(
        "activeSpotAssetCtx",
        { coin: "PURR/USDC" },
        new WebSocketRequestError("WebSocket connection permanently terminated", { request: {} }),
      ),
    );
    await tick(0);
    expect(result.current).toBe("lost");
  });

  it("全市场读口：没人订阅时按 transport 口径不报 fresh 以外的假象（读口只读不 retain）", async () => {
    const { sdk, wrapper } = makeHarness();
    renderHook(() => useSpotAssetCtxsFreshness(), { wrapper });
    await tick(0);
    expect(sdk.activeKeys()).toEqual([]);
  });
});
