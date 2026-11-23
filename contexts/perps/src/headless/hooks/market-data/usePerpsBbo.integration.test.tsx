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

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { usePerpsBbo } from "./usePerpsBbo";
import { usePerpsOrderBook } from "./usePerpsOrderBook";

function l2Frame(coin: string, bids: ReadonlyArray<string>, asks: ReadonlyArray<string>): unknown {
  return {
    coin,
    time: 1,
    levels: [bids.map((px) => ({ px, sz: "1", n: 1 })), asks.map((px) => ({ px, sz: "1", n: 1 }))],
  };
}

function bboFrame(coin: string, bid: string, ask: string): unknown {
  return {
    coin,
    time: 1,
    bbo: [
      { px: bid, sz: "1", n: 1 },
      { px: ask, sz: "1", n: 1 },
    ],
  };
}

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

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
    <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
  );
  return { subscriptionClient, wrapper };
}

describe("usePerpsBbo Published Interface", () => {
  it("与粗分组盘口并存时仍只消费独立 bbo channel", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        bbo: usePerpsBbo(["ETH"]),
        orderBook: usePerpsOrderBook(ethMarket, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:ETH", "l2:ETH"]),
    );
    act(() => {
      subscriptionClient.push("bbo", { coin: "ETH" }, bboFrame("ETH", "2451.9", "2452.0"));
      subscriptionClient.pushRaw("l2", { s: l2Frame("ETH", ["2451.9"], ["2452.0"]) });
    });
    await waitFor(() => expect(result.current.orderBook.status).toBe("present"));
    await waitFor(() => expect(result.current.bbo["ETH"]?.bid?.toFixed()).toBe("2451.9"));

    act(() => result.current.orderBook.select("sig:2"));
    await waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:ETH", "l2:ETH:2"]),
    );
    act(() => {
      subscriptionClient.pushRaw("l2", { s: l2Frame("ETH", ["2400"], ["2500"]) });
    });

    expect(result.current.bbo["ETH"]?.bid?.toFixed()).toBe("2451.9");
    expect(result.current.bbo["ETH"]?.ask?.toFixed()).toBe("2452");
  });

  it("projects multiple coins independently as BigNumber values", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => usePerpsBbo(["ETH", "BTC"]), { wrapper });

    await waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:BTC", "bbo:ETH"]),
    );
    act(() => {
      subscriptionClient.push("bbo", { coin: "ETH" }, bboFrame("ETH", "3000", "3001"));
      subscriptionClient.push("bbo", { coin: "BTC" }, bboFrame("BTC", "60000", "60001"));
    });

    await waitFor(() => expect(result.current["ETH"]?.bid?.toFixed()).toBe("3000"));
    expect(result.current["ETH"]?.ask?.toFixed()).toBe("3001");
    expect(result.current["BTC"]?.bid?.toFixed()).toBe("60000");
    expect(result.current["BTC"]?.ask?.toFixed()).toBe("60001");
  });

  it("converges subscriptions when the requested coin set changes", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result, rerender } = renderHook(({ coins }) => usePerpsBbo(coins), {
      initialProps: { coins: ["ETH", "BTC"] },
      wrapper,
    });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(2));

    rerender({ coins: ["BTC", "HYPE", "BTC"] });

    await waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:BTC", "bbo:HYPE"]),
    );
    act(() => {
      subscriptionClient.push("bbo", { coin: "BTC" }, bboFrame("BTC", "60000", "60001"));
    });
    await waitFor(() => expect(result.current["BTC"]?.bid?.toFixed()).toBe("60000"));
    expect(result.current["ETH"]).toBeUndefined();
    expect(result.current["HYPE"]).toEqual({ bid: undefined, ask: undefined });
    expect(subscriptionClient.closed).toContain("bbo:ETH");
    expect(subscriptionClient.opened.filter((key) => key === "bbo:BTC")).toHaveLength(1);
  });

  it("keeps no-frame, empty-book, and one-sided book states free of zero and NaN", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => usePerpsBbo(["ETH", "BTC", "HYPE"]), { wrapper });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(3));

    expect(result.current["ETH"]).toEqual({ bid: undefined, ask: undefined });
    act(() => {
      subscriptionClient.push("bbo", { coin: "BTC" }, { coin: "BTC", time: 1, bbo: [null, null] });
      subscriptionClient.push(
        "bbo",
        { coin: "HYPE" },
        {
          coin: "HYPE",
          time: 1,
          bbo: [{ px: "42.5", sz: "1", n: 1 }, null],
        },
      );
    });

    await waitFor(() => expect(result.current["HYPE"]?.bid?.toFixed()).toBe("42.5"));
    expect(result.current["BTC"]).toEqual({ bid: undefined, ask: undefined });
    expect(result.current["HYPE"]?.ask).toBeUndefined();
    expect(result.current["HYPE"]?.bid?.isFinite()).toBe(true);
    expect(result.current["HYPE"]?.bid?.isZero()).toBe(false);
  });
});
