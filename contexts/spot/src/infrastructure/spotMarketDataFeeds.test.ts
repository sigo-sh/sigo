/**
 * spotMarketDataFeeds：spot trades 追加流（合批不丢条、缓冲上限 50、per-coin 隔离）。
 * rAF 手动桩驱帧（同 perps marketDataFeeds 测试策略）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SpotAssetCtx } from "../domain/SpotAssetCtx";
import {
  createSpotBboFeed,
  createSpotCtxsFeed,
  createSpotTradesFeed,
  type SpotTrade,
} from "./spotMarketDataFeeds";
import type { SpotBboSnapshot, SpotSubscriptionRepository } from "./SpotSubscriptionRepository";

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    frameCb = cb;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {
    frameCb = null;
  };
});

afterEach(() => {
  vi.useRealTimers();
  frameCb = null;
});

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

function trade(px: string, time: number, side: "buy" | "sell" = "buy", tid = time): SpotTrade {
  return { px, sz: "1", side, hash: "0xshared", time, tid };
}

function makeSub() {
  const callbacks = new Map<string, (ts: ReadonlyArray<SpotTrade>) => void>();
  const errorCallbacks = new Map<string, (error: unknown) => void>();
  const sub = {
    subscribeTrades: (
      coin: string,
      cb: (ts: ReadonlyArray<SpotTrade>) => void,
      onError?: (error: unknown) => void,
    ) => {
      callbacks.set(coin, cb);
      if (onError) errorCallbacks.set(coin, onError);
      return () => {
        callbacks.delete(coin);
        errorCallbacks.delete(coin);
      };
    },
  } as unknown as SpotSubscriptionRepository;
  return {
    sub,
    push: (coin: string, ts: SpotTrade[]) => callbacks.get(coin)?.(ts),
    fail: (coin: string, error: unknown) => errorCallbacks.get(coin)?.(error),
    callbacks,
  };
}

function createFeed(sub: SpotSubscriptionRepository) {
  return createSpotTradesFeed(sub, async () => []);
}

describe("createSpotTradesFeed", () => {
  it("@107 首结果双挂起十秒后 failed，retry 重拉相同 coin 并恢复成交", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { sub } = makeSub();
    const load = vi
      .fn<(coin: string, signal: AbortSignal) => Promise<ReadonlyArray<SpotTrade>>>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValue([trade("12", 2), trade("11", 1)]);
    const feed = createSpotTradesFeed(sub, load);
    const release = feed.retain("@107");
    vi.advanceTimersByTime(10_000);
    flushFrame();
    expect(feed.storeFor("@107").getState()).toMatchObject({ status: "failed", trades: [] });
    expect(load.mock.calls[0]?.[1].aborted).toBe(false);
    feed.retry("@107");
    expect(load.mock.calls[0]?.[1].aborted).toBe(true);
    expect(feed.storeFor("@107").getState().status).toBe("loading");
    await Promise.resolve();
    flushFrame();
    expect(feed.storeFor("@107").getState()).toMatchObject({
      status: "ready",
      lastPx: "12",
      direction: "up",
    });
    expect(load).toHaveBeenNthCalledWith(2, "@107", expect.any(AbortSignal));
    release();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("同毫秒非单调 tid 的最后撮合决定 lastPx 与 direction", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("@107");

    push("@107", [trade("10.1", 100, "buy", 757462), trade("10.2", 100, "buy", 415625)]);
    flushFrame();
    expect(feed.storeFor("@107").getState()).toMatchObject({ lastPx: "10.2", direction: "up" });
    expect(
      feed
        .storeFor("@107")
        .getState()
        .trades.map((item) => item.px),
    ).toEqual(["10.2", "10.1"]);

    release();
  });

  it("历史种子成功发布 ready，并与 WS 恢复增量去重合并", async () => {
    const { sub, push } = makeSub();
    const feed = createSpotTradesFeed(sub, async () => [trade("10", 1), trade("11", 2)]);
    const release = feed.retain("@107");

    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("@107").getState()).toMatchObject({ status: "ready" });
    });
    push("@107", [trade("11", 2), trade("12", 3)]);
    flushFrame();
    expect(
      feed
        .storeFor("@107")
        .getState()
        .trades.map((item) => item.px),
    ).toEqual(["12", "11", "10"]);

    release();
  });

  it("历史 empty / failed 可区分，failed 后 WS 数据恢复 ready", async () => {
    const emptySource = makeSub();
    const emptyFeed = createSpotTradesFeed(emptySource.sub, async () => []);
    const releaseEmpty = emptyFeed.retain("@107");
    await vi.waitFor(() => {
      flushFrame();
      expect(emptyFeed.storeFor("@107").getState().status).toBe("empty");
    });

    const failedSource = makeSub();
    const failedFeed = createSpotTradesFeed(failedSource.sub, async () => {
      throw new Error("seed unavailable");
    });
    const releaseFailed = failedFeed.retain("@107");
    await vi.waitFor(() => {
      flushFrame();
      expect(failedFeed.storeFor("@107").getState().status).toBe("failed");
    });
    failedSource.push("@107", [trade("12", 3)]);
    flushFrame();
    expect(failedFeed.storeFor("@107").getState().status).toBe("ready");

    releaseEmpty();
    releaseFailed();
  });

  it("WS 建连失败且 seed pending 时发布 failed，迟到 seed 恢复 ready", async () => {
    const { sub, fail } = makeSub();
    let resolveSeed: ((trades: ReadonlyArray<SpotTrade>) => void) | undefined;
    const seed = new Promise<ReadonlyArray<SpotTrade>>((resolve) => {
      resolveSeed = resolve;
    });
    const feed = createSpotTradesFeed(sub, () => seed);
    const release = feed.retain("@107");

    fail("@107", new Error("ws unavailable"));
    flushFrame();
    expect(feed.storeFor("@107").getState()).toMatchObject({ status: "failed", trades: [] });

    resolveSeed?.([trade("12", 3)]);
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("@107").getState()).toMatchObject({ status: "ready" });
    });

    release();
  });

  it("WS-first 后迟到 seed 不覆盖新成交，并按 time + tid 去重", async () => {
    const { sub, push } = makeSub();
    let resolveSeed: ((trades: ReadonlyArray<SpotTrade>) => void) | undefined;
    const seed = new Promise<ReadonlyArray<SpotTrade>>((resolve) => {
      resolveSeed = resolve;
    });
    const feed = createSpotTradesFeed(sub, () => seed);
    const release = feed.retain("@107");

    push("@107", [trade("12", 3)]);
    flushFrame();
    resolveSeed?.([trade("10", 1), trade("11", 2), trade("12", 3)]);

    await vi.waitFor(() => {
      flushFrame();
      expect(
        feed
          .storeFor("@107")
          .getState()
          .trades.map((item) => item.px),
      ).toEqual(["12", "11", "10"]);
    });

    release();
  });

  it("订阅后收到推送 → trades 最新在前", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("HYPE/USDC");

    push("HYPE/USDC", [trade("10", 1), trade("11", 2)]);
    flushFrame();

    const state = feed.storeFor("HYPE/USDC").getState();
    expect(state.trades.map((t) => t.px)).toEqual(["11", "10"]);
    expect(state.lastPx).toBe("11");

    release();
  });

  it("一帧内多批推送合并 flush 一次，不丢条", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("HYPE/USDC");

    let notifications = 0;
    feed.storeFor("HYPE/USDC").subscribe(() => {
      notifications += 1;
    });

    push("HYPE/USDC", [trade("10", 1), trade("11", 2)]);
    push("HYPE/USDC", [trade("12", 3)]);
    expect(notifications).toBe(0); // rAF 未触发前不推

    flushFrame();
    expect(notifications).toBe(1); // 坍缩为一次通知
    const trades = feed.storeFor("HYPE/USDC").getState().trades;
    expect(trades.map((t) => t.px)).toEqual(["12", "11", "10"]);
    expect(trades.map((t) => t.hash)).toEqual(["0xshared", "0xshared", "0xshared"]);

    release();
  });

  it("滚动缓冲上限 50：超出时丢旧条", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("HYPE/USDC");

    push(
      "HYPE/USDC",
      Array.from({ length: 60 }, (_, i) => trade(String(100 + i), i)),
    );
    flushFrame();

    const trades = feed.storeFor("HYPE/USDC").getState().trades;
    expect(trades).toHaveLength(50);
    expect(trades[0]?.px).toBe("159"); // 最新在前

    release();
  });

  it("per-coin 隔离：HYPE 推送不影响 BTC；release 后 store 重置", () => {
    const { sub, push, callbacks } = makeSub();
    const feed = createFeed(sub);
    const rHype = feed.retain("HYPE/USDC");
    const rBtc = feed.retain("BTC/USDC");

    push("HYPE/USDC", [trade("10", 1)]);
    flushFrame();
    expect(feed.storeFor("HYPE/USDC").getState().trades).toHaveLength(1);
    expect(feed.storeFor("BTC/USDC").getState().trades).toHaveLength(0);

    rHype();
    expect(callbacks.has("HYPE/USDC")).toBe(false); // 退订 WS
    expect(feed.storeFor("HYPE/USDC").getState().trades).toHaveLength(0); // 重置防陈数据
    expect(feed.storeFor("HYPE/USDC").getState().lastPx).toBeUndefined();
    expect(callbacks.has("BTC/USDC")).toBe(true); // 不影响其他 coin

    rBtc();
  });
});

function makeBboSub() {
  const callbacks = new Map<string, (snapshot: SpotBboSnapshot) => void>();
  const errorCallbacks = new Map<string, (error: unknown) => void>();
  const sub = {
    subscribeBbo: (
      coin: string,
      cb: (snapshot: SpotBboSnapshot) => void,
      onError?: (error: unknown) => void,
    ) => {
      callbacks.set(coin, cb);
      if (onError) errorCallbacks.set(coin, onError);
      return () => {
        callbacks.delete(coin);
        errorCallbacks.delete(coin);
      };
    },
  } as unknown as SpotSubscriptionRepository;
  return {
    sub,
    push: (coin: string, s: SpotBboSnapshot) => callbacks.get(coin)?.(s),
    fail: (coin: string, error: unknown) => errorCallbacks.get(coin)?.(error),
  };
}

function bbo(bid: string, ask: string, time = 1): SpotBboSnapshot {
  return { coin: "PURR/USDC", time, bid: { px: bid, sz: "1" }, ask: { px: ask, sz: "1" } };
}

describe("createSpotBboFeed", () => {
  it("bbo channel 静默时用 full-precision l2Book 种子补首帧", async () => {
    const { sub } = makeBboSub();
    const feed = createSpotBboFeed(sub, () => Promise.resolve(bbo("4.5795", "4.6252")));
    const release = feed.retain("PURR/USDC");

    await Promise.resolve();
    await Promise.resolve();
    flushFrame();
    expect(feed.storeFor("PURR/USDC").getState().snapshot?.bid?.px).toBe("4.5795");
    release();
  });

  it("WS 首帧先到就不再采用种子", async () => {
    const { sub, push } = makeBboSub();
    let resolveSeed: (s: SpotBboSnapshot) => void = () => undefined;
    const feed = createSpotBboFeed(
      sub,
      () => new Promise<SpotBboSnapshot>((resolve) => (resolveSeed = resolve)),
    );
    const release = feed.retain("PURR/USDC");

    push("PURR/USDC", bbo("4.60", "4.61", 2));
    flushFrame();
    resolveSeed(bbo("4.5795", "4.6252", 1));
    await Promise.resolve();
    await Promise.resolve();
    flushFrame();

    expect(feed.storeFor("PURR/USDC").getState().snapshot?.bid?.px).toBe("4.60");
    release();
  });

  it("订阅失败时作废种子，不留陈旧数字冒充实时价差", async () => {
    const { sub, fail } = makeBboSub();
    let resolveSeed: (s: SpotBboSnapshot) => void = () => undefined;
    const feed = createSpotBboFeed(
      sub,
      () => new Promise<SpotBboSnapshot>((resolve) => (resolveSeed = resolve)),
    );
    const release = feed.retain("PURR/USDC");

    fail("PURR/USDC", new Error("ws open failed"));
    flushFrame();
    resolveSeed(bbo("4.5795", "4.6252"));
    await Promise.resolve();
    await Promise.resolve();
    flushFrame();

    expect(feed.storeFor("PURR/USDC").getState().snapshot).toBeUndefined();
    release();
  });

  it("释放订阅时中止仍在飞的种子请求", () => {
    const { sub } = makeBboSub();
    let seedSignal: AbortSignal | undefined;
    const feed = createSpotBboFeed(sub, (_coin, signal) => {
      seedSignal = signal;
      return new Promise<SpotBboSnapshot>(() => undefined);
    });
    const release = feed.retain("PURR/USDC");

    expect(seedSignal?.aborted).toBe(false);
    release();
    expect(seedSignal?.aborted).toBe(true);
  });

  it("种子失败不影响后续 WS 帧", async () => {
    const { sub, push } = makeBboSub();
    const feed = createSpotBboFeed(sub, () => Promise.reject(new Error("429")));
    const release = feed.retain("PURR/USDC");

    await Promise.resolve();
    await Promise.resolve();
    expect(feed.storeFor("PURR/USDC").getState().snapshot).toBeUndefined();

    push("PURR/USDC", bbo("4.60", "4.61", 2));
    flushFrame();
    expect(feed.storeFor("PURR/USDC").getState().snapshot?.ask?.px).toBe("4.61");
    release();
  });
});

describe("createSpotCtxsFeed", () => {
  function makeCtxsSub() {
    let push: ((frame: ReadonlyArray<SpotAssetCtx>) => void) | undefined;
    let subscribes = 0;
    const sub = {
      subscribeSpotAssetCtxs: (cb: (frame: ReadonlyArray<SpotAssetCtx>) => void) => {
        subscribes += 1;
        push = cb;
        return () => {
          push = undefined;
        };
      },
      spotAssetCtxsFreshness: () => ({
        getSnapshot: () => "fresh" as const,
        subscribe: () => () => undefined,
      }),
    } as unknown as SpotSubscriptionRepository;
    return {
      sub,
      push: (frame: ReadonlyArray<SpotAssetCtx>) => push?.(frame),
      get subscribes() {
        return subscribes;
      },
    };
  }

  function ctx(coin: string, markPx: string): SpotAssetCtx {
    return { coin, markPx, prevDayPx: "1", dayNtlVlm: "1", midPx: null, circulatingSupply: "1" };
  }

  it("按 coin 建索引，整帧全量替换（上一帧独有的 coin 不残留）", () => {
    const src = makeCtxsSub();
    const feed = createSpotCtxsFeed(src.sub);
    const release = feed.retain();

    src.push([ctx("@1035", "69.41"), ctx("@147", "1.5")]);
    flushFrame();
    expect(feed.store.getState().ctxs.get("@1035")?.markPx).toBe("69.41");

    // 🔴 相邻帧长度相同而 coin 集合变了：按下标对齐会串价，按 coin 建 map 才不会。
    src.push([ctx("@1035", "70.00"), ctx("@999", "3.0")]);
    flushFrame();
    const ctxs = feed.store.getState().ctxs;
    expect(ctxs.get("@1035")?.markPx).toBe("70.00");
    expect(ctxs.get("@999")?.markPx).toBe("3.0");
    expect(ctxs.has("@147")).toBe(false);

    release();
  });

  it("一帧内多条推送坍缩为一次通知；多个消费方共享一份订阅", () => {
    const src = makeCtxsSub();
    const feed = createSpotCtxsFeed(src.sub);
    const r1 = feed.retain();
    const r2 = feed.retain();
    expect(src.subscribes).toBe(1);

    let notifications = 0;
    feed.store.subscribe(() => {
      notifications += 1;
    });

    src.push([ctx("@1035", "1")]);
    src.push([ctx("@1035", "2")]);
    expect(notifications).toBe(0);

    flushFrame();
    expect(notifications).toBe(1);
    expect(feed.store.getState().ctxs.get("@1035")?.markPx).toBe("2");

    r1();
    r2();
  });
});
