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
import { useSpotOrderBook } from "./useSpotOrderBook";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7",
  isCanonical: false,
  isStrict: false,
});

function l2Frame(px: string) {
  return {
    coin: "@107",
    time: 1,
    levels: [[{ px, sz: "2", n: 1 }], [{ px, sz: "3", n: 1 }]],
  };
}

describe("useSpotOrderBook Published Interface", () => {
  it("uses raw Spot coin and switches the canonical server subscription", async () => {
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
    const { result } = renderHook(() => useSpotOrderBook(market, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:@107"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("38.12") }));
    await waitFor(() => expect(result.current.status).toBe("present"));
    expect(result.current).toMatchObject({
      selectedOptionId: "sig:5:m:1",
      snapshot: {
        bids: [{ px: "38.12", sz: "2" }],
        asks: [{ px: "38.12", sz: "3" }],
      },
    });

    act(() => result.current.select("sig:4"));
    expect(result.current).toMatchObject({
      status: "present",
      pendingOptionId: expect.any(String),
    });
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:@107", "l2:@107:4"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("38.1") }));
    await waitFor(() => expect(result.current.status).toBe("present"));
    expect(result.current.selectedOptionId).toBe("sig:4");
  });

  it("shares one subscription and ignores obsolete grouped frames", async () => {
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
    const { result } = renderHook(
      () => ({
        first: useSpotOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
        second: useSpotOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:@107"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("38.12") }));
    await waitFor(() => expect(result.current.first.status).toBe("present"));

    const late = subscriptionClient.capture("l2", { c: "@107" });
    act(() => {
      result.current.first.select("sig:4");
      result.current.first.select("sig:3");
    });
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:@107", "l2:@107:3"]));
    act(() => late({ s: l2Frame("38.1") }));
    expect(result.current.first.pendingOptionId).toBeDefined();
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("38") }));
    await waitFor(() => expect(result.current.first.status).toBe("present"));
    expect(result.current.second).toMatchObject({ status: "present", selectedOptionId: "sig:3" });
    expect(subscriptionClient.activeKeys()).toEqual(["l2:@107:3"]);
  });
});
