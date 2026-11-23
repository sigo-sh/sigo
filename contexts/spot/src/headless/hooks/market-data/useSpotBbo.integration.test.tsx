// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotBbo } from "./useSpotBbo";
import { useSpotOrderBook } from "./useSpotOrderBook";

const market = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xc1fb593a",
  isCanonical: true,
  isStrict: true,
});

function bboFrame(bid: string | null, ask: string | null) {
  return {
    coin: "PURR/USDC",
    time: 1,
    bbo: [
      bid === null ? null : { px: bid, sz: "1", n: 1 },
      ask === null ? null : { px: ask, sz: "1", n: 1 },
    ],
  };
}

function l2Frame(bid: string, ask: string) {
  return {
    coin: "PURR/USDC",
    time: 1,
    levels: [[{ px: bid, sz: "2", n: 1 }], [{ px: ask, sz: "3", n: 1 }]],
  };
}

function makeHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const deps = {
    infoClient: {} as InfoClient,
    ...subscriptionClient.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
  );
  return { subscriptionClient, wrapper };
}

describe("useSpotBbo Published Interface", () => {
  it("与粗分组盘口并存时仍只消费独立 bbo channel", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        bbo: useSpotBbo(market, ACTIVE_MARKET_DATA_DEMAND),
        orderBook: useSpotOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:PURR/USDC", "l2:PURR/USDC"]),
    );
    act(() => {
      subscriptionClient.push("bbo", { coin: "PURR/USDC" }, bboFrame("4.5795", "4.6252"));
      subscriptionClient.pushRaw("l2", { s: l2Frame("4.5795", "4.6252") });
    });
    await waitFor(() => expect(result.current.orderBook.status).toBe("present"));
    await waitFor(() => expect(result.current.bbo?.bid.toFixed()).toBe("4.5795"));

    // 切到粗分组档：可视盘口换成桶价，BBO 必须一动不动。
    act(() => result.current.orderBook.select("sig:2"));
    await waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:PURR/USDC", "l2:PURR/USDC:2"]),
    );
    act(() => {
      subscriptionClient.pushRaw("l2", { s: l2Frame("4.5", "4.7") });
    });

    expect(result.current.bbo?.bid.toFixed()).toBe("4.5795");
    expect(result.current.bbo?.ask.toFixed()).toBe("4.6252");
  });

  it("bbo 帧独立推进：grouped 盘口不动也能更新 BBO", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => useSpotBbo(market, ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(subscriptionClient.activeKeys()).toEqual(["bbo:PURR/USDC"]));
    act(() => subscriptionClient.push("bbo", { coin: "PURR/USDC" }, bboFrame("4.5795", "4.6252")));
    await waitFor(() => expect(result.current?.ask.toFixed()).toBe("4.6252"));

    act(() => subscriptionClient.push("bbo", { coin: "PURR/USDC" }, bboFrame("4.58", "4.6")));
    await waitFor(() => expect(result.current?.ask.toFixed()).toBe("4.6"));
  });

  it("单边空盘口不产出 BBO", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => useSpotBbo(market, ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(subscriptionClient.activeKeys()).toEqual(["bbo:PURR/USDC"]));
    act(() => subscriptionClient.push("bbo", { coin: "PURR/USDC" }, bboFrame(null, "4.6252")));
    await waitFor(() => expect(result.current).toBeUndefined());
  });

  it("无市场时不开订阅", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => useSpotBbo(null, ACTIVE_MARKET_DATA_DEMAND), { wrapper });

    await waitFor(() => expect(result.current).toBeUndefined());
    expect(subscriptionClient.activeKeys()).toEqual([]);
  });
});
