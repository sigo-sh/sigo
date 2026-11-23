// @vitest-environment jsdom
/**
 * 回归：切换 coin 时，旧 coin 的 l2 快照必须立即作废。
 *
 * bug 史：旧 useState 实现里换 coin 后 `book` 仍持有旧 coin levels，新 market
 * （新 szDecimals）格式化旧 size 截断到 0 → RangeError 崩溃。行情层 per-coin
 * store 把重置语义结构性内化（新 coin = 新 store 从 undefined 起步），本测试
 * 锁住该性质不回退。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CoinFeed } from "@sigla/shared-kernel";

import type {
  L2BookSnapshot,
  PerpsSubscriptionRepository,
} from "../../../infrastructure/PerpsSubscriptionRepository";
import {
  createL2BookFeed,
  type L2BookState,
} from "../../../infrastructure/realtime/marketDataFeeds";
import { useOrderBook } from "./useOrderBook";

// 每个 coin 一个回调登记表（假 WS 源）+ 真 L2BookFeed
const callbacks = new Map<string, (b: L2BookSnapshot) => void>();
let feed: CoinFeed<L2BookState>;

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ l2: feed }),
}));

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frameCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCb = null;
  });
  const fakeSub = {
    subscribeL2Book: (coin: string, cb: (b: L2BookSnapshot) => void) => {
      callbacks.set(coin, cb);
      return () => callbacks.delete(coin);
    },
  } as unknown as PerpsSubscriptionRepository;
  feed = createL2BookFeed(fakeSub);
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCb = null;
  callbacks.clear();
});

function snapshot(coin: string): L2BookSnapshot {
  return { coin, time: 0, bids: [], asks: [] };
}

/** 推送快照并驱动一帧。 */
function pushAndFlush(coin: string, b: L2BookSnapshot): void {
  act(() => {
    callbacks.get(coin)?.(b);
    const cb = frameCb;
    frameCb = null;
    cb?.(0);
  });
}

describe("useOrderBook（行情层）", () => {
  it("切换 coin 后立即丢弃旧 coin 快照（不返回 stale book）", () => {
    const { result, rerender } = renderHook(({ coin }) => useOrderBook(coin), {
      initialProps: { coin: "ETH" },
    });

    pushAndFlush("ETH", snapshot("ETH"));
    expect(result.current?.coin).toBe("ETH");

    // 切到 BTC：新 BTC 快照尚未到达
    rerender({ coin: "BTC" });

    // 关键断言：绝不能漏出旧 ETH 快照（否则新 market 会拿旧 levels 崩溃）
    expect(result.current).toBeUndefined();

    // BTC 快照到达后正常返回；且旧 ETH 订阅已退（末个订阅者离开）
    pushAndFlush("BTC", snapshot("BTC"));
    expect(result.current?.coin).toBe("BTC");
    expect(callbacks.has("ETH")).toBe(false);
  });

  it("一帧内多条 l2 推送只触发一次重渲（latest-wins）", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useOrderBook("ETH");
    });
    const baseline = renders;

    act(() => {
      callbacks.get("ETH")?.({ ...snapshot("ETH"), time: 1 });
      callbacks.get("ETH")?.({ ...snapshot("ETH"), time: 2 });
      callbacks.get("ETH")?.({ ...snapshot("ETH"), time: 3 });
      const cb = frameCb;
      frameCb = null;
      cb?.(0);
    });

    expect(result.current?.time).toBe(3); // 取最新
    expect(renders).toBe(baseline + 1); // 坍缩为一次
  });
});
