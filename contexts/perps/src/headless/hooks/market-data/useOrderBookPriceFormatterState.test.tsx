// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type CoinFeed,
} from "@sigla/shared-kernel";

import type { AssetCtx } from "../../../domain/entities/AssetCtx";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";
import {
  createAssetCtxFeed,
  type AssetCtxState,
} from "../../../infrastructure/realtime/marketDataFeeds";
import { useOrderBookPriceFormatterState } from "./useMarketPriceFormatter";

const callbacks = new Map<string, (ctx: AssetCtx) => void>();
let feed: CoinFeed<AssetCtxState>;
const frames = new Map<number, FrameRequestCallback>();
vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ assetCtx: feed }),
}));

const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const hip3 = new PerpMarket({
  coin: "ez:ETH",
  perpDex: "ez",
  assetIndex: 110000,
  szDecimals: 4,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const btc = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

beforeEach(() => {
  let nextId = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(++nextId, cb);
    return nextId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const repository = {
    subscribeAssetCtx: (coin: string, cb: (ctx: AssetCtx) => void) => {
      callbacks.set(coin, cb);
      return () => callbacks.delete(coin);
    },
  } as unknown as PerpsSubscriptionRepository;
  feed = createAssetCtxFeed(repository);
});
afterEach(() => {
  vi.unstubAllGlobals();
  callbacks.clear();
  frames.clear();
});
function push(coin: string, midPx: string | undefined) {
  act(() => {
    callbacks.get(coin)?.({ markPx: "90000", midPx } as AssetCtx);
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((frame) => frame(0));
  });
}

describe("盘口当前订阅参考价", () => {
  it("HIP-3 不依赖 allMids/mark：当前 mid 到达前不就绪，首个 formatter 即为一位", () => {
    const { result } = renderHook(() =>
      useOrderBookPriceFormatterState(hip3, ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(result.current.isReferencePriceReady).toBe(false);
    push("ez:ETH", undefined);
    expect(result.current.isReferencePriceReady).toBe(false);
    push("ez:ETH", "1968.45");
    expect(result.current.isReferencePriceReady).toBe(true);
    expect(result.current.formatPrice("1968.4")).toBe("1,968.4");
    expect(result.current.formatPrice("2000")).toBe("2,000.0");
  });

  it("ETH→BTC→ETH 隔离 coin 并拒绝退订后保留的陈 mid", () => {
    const { result, rerender } = renderHook(
      ({ market }) => useOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND),
      { initialProps: { market: eth } },
    );
    push("ETH", "2563.05");
    expect(result.current.formatPrice("2563")).toBe("2,563.0");
    rerender({ market: btc });
    expect(result.current.isReferencePriceReady).toBe(false);
    push("BTC", "80000");
    expect(result.current.formatPrice("80001")).toBe("80,001");
    rerender({ market: eth });
    expect(result.current.isReferencePriceReady).toBe(false);
    push("ETH", "2564");
    expect(result.current.formatPrice("2563")).toBe("2,563.0");
  });

  it("data/display demand 保留租约，恢复显示取最新 mid，失焦释放", () => {
    const { result, rerender } = renderHook(
      ({ demand }) => useOrderBookPriceFormatterState(eth, demand),
      { initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    push("ETH", "2563");
    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    push("ETH", "99");
    expect(result.current.formatPrice("80")).toBe("80.0");
    expect(callbacks.has("ETH")).toBe(true);
    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(result.current.formatPrice("80")).toBe("80.00");
    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    expect(callbacks.has("ETH")).toBe(false);
  });
});
