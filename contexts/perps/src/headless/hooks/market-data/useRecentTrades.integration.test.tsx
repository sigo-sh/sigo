// @vitest-environment jsdom
/**
 * useRecentTrades 生命周期：同一页面实例重渲不重复订阅，后续 WS 增量仍持续进入 store，
 * 只有页面真正卸载时才释放订阅。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type CoinFeed } from "@sigla/shared-kernel";

import { RecentTrade } from "../../../domain/entities/RecentTrade";
import type {
  PerpsSubscriptionRepository,
  PerpTrade,
} from "../../../infrastructure/PerpsSubscriptionRepository";
import {
  createTradesFeed,
  type TradesState,
} from "../../../infrastructure/realtime/marketDataFeeds";
import { useRecentTrades } from "./useRecentTrades";

let feed: CoinFeed<TradesState>;
let tradeCallback: ((trades: ReadonlyArray<PerpTrade>) => void) | undefined;
let tradeErrorCallback: ((error: unknown) => void) | undefined;
let subscribeCount = 0;
let unsubscribeCount = 0;
let frameCallback: FrameRequestCallback | null = null;

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ trades: feed }),
}));

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frameCallback = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCallback = null;
  });
  subscribeCount = 0;
  unsubscribeCount = 0;
  tradeCallback = undefined;
  tradeErrorCallback = undefined;

  const subscription = {
    subscribeTrades: (
      _coin: string,
      callback: (trades: ReadonlyArray<PerpTrade>) => void,
      onError?: (error: unknown) => void,
    ) => {
      subscribeCount += 1;
      tradeCallback = callback;
      tradeErrorCallback = onError;
      return () => {
        unsubscribeCount += 1;
        tradeCallback = undefined;
        tradeErrorCallback = undefined;
      };
    },
  } as unknown as PerpsSubscriptionRepository;
  feed = createTradesFeed(
    subscription,
    () => new Promise<ReadonlyArray<PerpTrade>>(() => undefined),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCallback = null;
});

function pushTrade(timestamp: number): void {
  act(() => {
    tradeCallback?.([
      new RecentTrade({
        coin: "ETH",
        price: "2450.25",
        size: "0.125",
        side: "buy",
        hash: `0x${timestamp}`,
        timestamp,
        tid: timestamp,
      }),
    ]);
    const callback = frameCallback;
    frameCallback = null;
    callback?.(0);
  });
}

describe("useRecentTrades", () => {
  it("同一页面重渲不重复订阅，且返回后仍接收后续成交", () => {
    const { result, rerender, unmount } = renderHook(() =>
      useRecentTrades("ETH", ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(subscribeCount).toBe(1);

    pushTrade(1);
    expect(result.current.trades.map((trade) => trade.identity)).toEqual(["1:ETH:1"]);

    rerender();
    expect(subscribeCount).toBe(1);
    expect(unsubscribeCount).toBe(0);

    pushTrade(2);
    expect(result.current.trades.map((trade) => trade.identity)).toEqual(["2:ETH:2", "1:ETH:1"]);
    expect(subscribeCount).toBe(1);

    unmount();
    expect(unsubscribeCount).toBe(1);
  });

  it("发布当前 coin 的 retry，并在 failed 后同步回 loading 且不重复订阅", () => {
    const { result, unmount } = renderHook(() => useRecentTrades("ETH", ACTIVE_MARKET_DATA_DEMAND));

    act(() => {
      tradeErrorCallback?.(new Error("ws unavailable"));
      const callback = frameCallback;
      frameCallback = null;
      callback?.(0);
    });
    expect(result.current.status).toBe("failed");

    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");
    expect(subscribeCount).toBe(2);
    expect(unsubscribeCount).toBe(1);

    act(() => result.current.retry());
    expect(subscribeCount).toBe(2);

    unmount();
    expect(unsubscribeCount).toBe(2);
  });
});
