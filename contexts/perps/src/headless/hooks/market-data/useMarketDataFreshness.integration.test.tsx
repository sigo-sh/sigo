// @vitest-environment jsdom
/**
 * 行情新鲜度读口（SIG-69，ADR-0324）：mark（`activeAssetCtx`）与 mids（`allMids`）各看自己的 raw key。
 * 真 transport + 真 feed + 真 hook，替身只在 SDK 层（`FakeSubscriptionClient`）。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { useMarkPrice } from "./useAssetCtx";
import { useMarkPriceFreshness, useMidsFreshness } from "./useMarketDataFreshness";
import { useMarketMid } from "./useMarketMid";

function ctx(markPx: string) {
  return {
    dayNtlVlm: "1",
    funding: "0.0001",
    openInterest: "1",
    prevDayPx: "1",
    markPx,
    midPx: markPx,
    oraclePx: markPx,
    premium: null,
  };
}

function makeHarness() {
  const sdk = new FakeSubscriptionClient();
  const deps = {
    infoClient: {} as InfoClient,
    ...sdk.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
  );
  return { sdk, wrapper };
}

async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("行情新鲜度（SIG-69）", () => {
  it("🔴 只停 activeAssetCtx：mark 12s 内转 stale，allMids 的帧续不了它的命，帧恢复即 fresh", async () => {
    const { sdk, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        mark: useMarkPrice("BTC", ACTIVE_MARKET_DATA_DEMAND),
        markFreshness: useMarkPriceFreshness("BTC"),
        mid: useMarketMid("BTC", ACTIVE_MARKET_DATA_DEMAND),
        midsFreshness: useMidsFreshness(),
      }),
      { wrapper },
    );
    await tick(0);
    act(() => {
      sdk.push("activeAssetCtx", { coin: "BTC" }, { coin: "BTC", ctx: ctx("60000") });
      sdk.push("allMids", {}, { mids: { BTC: "60000" } });
    });
    expect(result.current.markFreshness).toBe("fresh");
    expect(result.current.midsFreshness).toBe("fresh");

    // 之后只推 allMids：ctx channel 超时转 stale，mids 一直 fresh。
    for (let i = 0; i < 5; i += 1) {
      await tick(3_000);
      act(() => sdk.push("allMids", {}, { mids: { BTC: "60001" } }));
    }
    expect(result.current.markFreshness).toBe("stale");
    expect(result.current.midsFreshness).toBe("fresh");
    expect(result.current.mark).toBe("60000");

    act(() => sdk.push("activeAssetCtx", { coin: "BTC" }, { coin: "BTC", ctx: ctx("60010") }));
    expect(result.current.markFreshness).toBe("fresh");
  });

  it("🔴 只停 allMids：mids 转 stale，mark 照常 fresh", async () => {
    const { sdk, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        mark: useMarkPrice("BTC", ACTIVE_MARKET_DATA_DEMAND),
        markFreshness: useMarkPriceFreshness("BTC"),
        mid: useMarketMid("BTC", ACTIVE_MARKET_DATA_DEMAND),
        midsFreshness: useMidsFreshness(),
      }),
      { wrapper },
    );
    await tick(0);
    act(() => {
      sdk.push("activeAssetCtx", { coin: "BTC" }, { coin: "BTC", ctx: ctx("60000") });
      sdk.push("allMids", {}, { mids: { BTC: "60000" } });
    });
    for (let i = 0; i < 5; i += 1) {
      await tick(3_000);
      act(() => sdk.push("activeAssetCtx", { coin: "BTC" }, { coin: "BTC", ctx: ctx(`6000${i}`) }));
    }
    expect(result.current.midsFreshness).toBe("stale");
    expect(result.current.markFreshness).toBe("fresh");
  });
});
