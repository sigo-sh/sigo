// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, createHlBookGroupingPreferenceKey } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import { OutcomeRuntimeProvider } from "../providers/OutcomeRuntimeProvider";
import { useOutcomeOrderBook } from "./useOutcomeOrderBook";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Question",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: OUTCOME_MIN_NOTIONAL,
});

function l2Frame(px: string) {
  return {
    coin: market.yesCoin,
    time: 1,
    levels: [[{ px, sz: "2", n: 1 }], [{ px, sz: "3", n: 1 }]],
  };
}

function createHarness(preferences = new MemoryHlBookGroupingPreferenceStore()) {
  const subscriptionClient = new FakeSubscriptionClient();
  const deps = {
    infoClient: {} as InfoClient,
    ...subscriptionClient.realtime(),
    network: "testnet" as const,
    orderBookPreferences: preferences,
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <OutcomeRuntimeProvider deps={deps}>{children}</OutcomeRuntimeProvider>
  );
  return { subscriptionClient, wrapper };
}

describe("useOutcomeOrderBook Published Interface", () => {
  it("starts with the Outcome sig:3 default and switches canonical server grouping", async () => {
    const { subscriptionClient, wrapper } = createHarness();
    const { result } = renderHook(() => useOutcomeOrderBook(market, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:#70030:3"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("0.5") }));
    await waitFor(() => expect(result.current.status).toBe("present"));
    expect(result.current.selectedOptionId).toBe("sig:3");

    act(() => result.current.select("sig:5:m:5"));
    // 切档位在途：`status` 留在 `present`（快照仍是旧档位那帧，不回落 loading），
    // `selectedOptionId` 立刻跟上用户的选择（选择器要即时反馈），
    // 「这一档的首帧还没到、壳不得按它渲染快照」由 `pendingOptionId` 单独承载。
    expect(result.current).toMatchObject({
      status: "present",
      selectedOptionId: "sig:5:m:5",
      pendingOptionId: "sig:5:m:5",
    });
    await waitFor(() =>
      expect(subscriptionClient.opened).toEqual(["l2:#70030:3", "l2:#70030:5:5"]),
    );
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("0.5") }));
    await waitFor(() => expect(result.current.selectedOptionId).toBe("sig:5:m:5"));
  });

  it("maps a persisted equivalent descriptor without subscription/UI drift", async () => {
    const key = createHlBookGroupingPreferenceKey({ network: "testnet", rawCoin: "#70030" });
    const preferences = new MemoryHlBookGroupingPreferenceStore({ [key]: "sig:5:m:2" });
    const { subscriptionClient, wrapper } = createHarness(preferences);
    const { result } = renderHook(() => useOutcomeOrderBook(market, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:#70030:2:5"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("0.05") }));
    await waitFor(() => expect(result.current.status).toBe("present"));
    expect(result.current).toMatchObject({
      selectedOptionId: "sig:5:m:1",
      options: [
        { id: "sig:5:m:1", label: "0.00001" },
        { id: "sig:3", label: "0.0001" },
        { id: "sig:2", label: "0.001" },
      ],
    });
    expect(subscriptionClient.activeKeys()).toEqual(["l2:#70030:2:5"]);
    expect(preferences.get(key)).toBe("sig:5:m:2");
  });

  it("shares one subscription and rejects rapid obsolete generations", async () => {
    const { subscriptionClient, wrapper } = createHarness();
    const { result } = renderHook(
      () => ({
        first: useOutcomeOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
        second: useOutcomeOrderBook(market, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:#70030:3"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("0.5") }));
    await waitFor(() => expect(result.current.first.status).toBe("present"));

    const late = subscriptionClient.capture("l2", { c: "#70030", s: 3 });
    act(() => {
      result.current.first.select("sig:4");
      result.current.first.select("sig:2");
    });
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:#70030:3", "l2:#70030:2"]));
    act(() => late({ s: l2Frame("0.4") }));
    // 过期世代（sig:4）的帧不得落地：pendingOptionId 仍指向最后一次 select 的 sig:2。
    expect(result.current.first).toMatchObject({ status: "present", pendingOptionId: "sig:2" });
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("0.5") }));
    await waitFor(() => expect(result.current.first.status).toBe("present"));
    expect(result.current.second).toMatchObject({
      status: "present",
      selectedOptionId: "sig:2",
      pendingOptionId: undefined,
    });
    expect(subscriptionClient.activeKeys()).toEqual(["l2:#70030:2"]);
  });

  it("data 需求为假不订阅，恢复后才订阅；display 为假只停发布", async () => {
    const { subscriptionClient, wrapper } = createHarness();
    const { result, rerender } = renderHook(({ demand }) => useOutcomeOrderBook(market, demand), {
      wrapper,
      initialProps: { demand: { display: true, data: false } },
    });
    expect(subscriptionClient.opened).toEqual([]);

    rerender({ demand: { display: true, data: true } });
    await waitFor(() => expect(subscriptionClient.opened).toEqual(["l2:#70030:3"]));
    act(() => subscriptionClient.pushRaw("l2", { s: l2Frame("0.5") }));
    await waitFor(() => expect(result.current.status).toBe("present"));

    // 被遮挡：订阅保留，新帧不发布给壳。
    rerender({ demand: { display: false, data: true } });
    expect(subscriptionClient.activeKeys()).toEqual(["l2:#70030:3"]);
  });
});
