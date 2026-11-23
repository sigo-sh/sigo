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
import { usePerpsOrderBook } from "./usePerpsOrderBook";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function l2Frame(px: string) {
  return {
    coin: "ETH",
    time: 1,
    levels: [[{ px, sz: "2", n: 1 }], [{ px, sz: "3", n: 1 }]],
  };
}

describe("usePerpsOrderBook Published Interface", () => {
  it("accepts a complete market and switches the canonical server subscription", async () => {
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
    const { result } = renderHook(() => usePerpsOrderBook(market, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:ETH"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("1881") }));
    await waitFor(() => expect(result.current.status).toBe("present"));
    expect(result.current.selectedOptionId).toBe("sig:5:m:1");

    act(() => result.current.select("sig:4"));
    expect(result.current).toMatchObject({
      status: "present",
      pendingOptionId: expect.any(String),
    });
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:ETH", "l2:ETH:4"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("1881") }));
    await waitFor(() => expect(result.current.status).toBe("present"));
    expect(result.current.selectedOptionId).toBe("sig:4");
  });

  it("shares one subscription across consumers and rejects frames from rapid obsolete selections", async () => {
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
    const { result } = renderHook(
      () => ({
        first: usePerpsOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
        second: usePerpsOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:ETH"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("1881") }));
    await waitFor(() => expect(result.current.first.status).toBe("present"));
    expect(result.current.second).toMatchObject({
      status: "present",
      selectedOptionId: "sig:5:m:1",
    });

    const late = subscriptionClient.capture("l2", { c: "ETH" });
    act(() => {
      result.current.first.select("sig:4");
      result.current.first.select("sig:3");
    });
    expect(result.current.first).toMatchObject({
      status: "present",
      pendingOptionId: expect.any(String),
    });
    expect(result.current.second).toMatchObject({
      status: "present",
      pendingOptionId: expect.any(String),
    });
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:ETH", "l2:ETH:3"]));

    act(() => late({ s: l2Frame("1880") }));
    expect(result.current.first.pendingOptionId).toBeDefined();
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("1900") }));
    await waitFor(() => expect(result.current.first.status).toBe("present"));
    expect(result.current.first).toMatchObject({ selectedOptionId: "sig:3" });
    expect(result.current.second).toMatchObject({ selectedOptionId: "sig:3" });
    expect(subscriptionClient.activeKeys()).toEqual(["l2:ETH:3"]);
  });

  it("六档逐一 select 后先 switching，匹配服务端帧到达才 ready", async () => {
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
    const { result } = renderHook(() => usePerpsOrderBook(market, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:ETH"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("1881") }));
    await waitFor(() => expect(result.current.status).toBe("present"));

    const groupings = [
      ["sig:5:m:2", "0.2", { type: "l2", c: "ETH", s: 5, m: 2 }],
      ["sig:5:m:5", "0.5", { type: "l2", c: "ETH", s: 5, m: 5 }],
      ["sig:4", "1", { type: "l2", c: "ETH", s: 4 }],
      ["sig:3", "10", { type: "l2", c: "ETH", s: 3 }],
      ["sig:2", "100", { type: "l2", c: "ETH", s: 2 }],
      ["sig:5:m:1", "0.1", { type: "l2", c: "ETH", s: 5 }],
    ] as const;

    for (const [index, [id, label, request]] of groupings.entries()) {
      act(() => result.current.select(id));
      // 切档位在途：旧快照留着（壳靠 pendingOptionId 决定别按新档位画它）。
      expect(result.current).toMatchObject({ pendingOptionId: id, selectedOptionId: id });
      await waitFor(() => expect(subscriptionClient.opened).toHaveLength(index + 2));
      expect(subscriptionClient.rawOpened.at(-1)?.payload).toEqual(request);
      act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("1881") }));
      await waitFor(() => expect(result.current.status).toBe("present"));
      expect(result.current.selectedOptionId).toBe(id);
      expect(result.current.options.find((option) => option.id === id)?.label).toBe(label);
    }
  });
});
