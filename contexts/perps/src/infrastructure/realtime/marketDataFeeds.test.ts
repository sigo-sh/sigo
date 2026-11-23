/**
 * marketDataFeeds：trades 追加流（一帧合批不丢条、滚动缓冲上限、写侧 lastPx/direction
 * 派生）+ CoinFeed per-coin 隔离与 refcount 生命周期。rAF 手动桩驱帧。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RecentTrade } from "../../domain/entities/RecentTrade";
import type {
  BboSnapshot,
  PerpsSubscriptionRepository,
  PerpTrade,
} from "../PerpsSubscriptionRepository";
import { createBboFeed, createTradesFeed } from "./marketDataFeeds";

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frameCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCb = null;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  frameCb = null;
});

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

function trade(px: string, time: number, side: "buy" | "sell" = "buy", tid = time): PerpTrade {
  return new RecentTrade({
    coin: "ETH",
    price: px,
    size: "1",
    side,
    hash: "0xshared",
    timestamp: time,
    tid,
  });
}

/** 假 trades WS 源。 */
function makeSub() {
  const callbacks = new Map<string, (ts: ReadonlyArray<PerpTrade>) => void>();
  const errorCallbacks = new Map<string, (error: unknown) => void>();
  let subscribeCount = 0;
  let unsubscribeCount = 0;
  const sub = {
    subscribeTrades: (
      coin: string,
      cb: (ts: ReadonlyArray<PerpTrade>) => void,
      onError?: (error: unknown) => void,
    ) => {
      subscribeCount += 1;
      callbacks.set(coin, cb);
      if (onError) errorCallbacks.set(coin, onError);
      return () => {
        unsubscribeCount += 1;
        callbacks.delete(coin);
        errorCallbacks.delete(coin);
      };
    },
  } as unknown as PerpsSubscriptionRepository;
  return {
    sub,
    push: (coin: string, ts: PerpTrade[]) => callbacks.get(coin)?.(ts),
    fail: (coin: string, error: unknown) => errorCallbacks.get(coin)?.(error),
    callbacks,
    get subscribeCount() {
      return subscribeCount;
    },
    get unsubscribeCount() {
      return unsubscribeCount;
    },
  };
}

function createFeed(sub: PerpsSubscriptionRepository) {
  return createTradesFeed(sub, async () => []);
}

describe("createTradesFeed", () => {
  it("ETH 首结果双挂起十秒后 failed，retry 重拉相同 coin 并恢复成交", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { sub } = makeSub();
    const load = vi
      .fn<(coin: string, signal: AbortSignal) => Promise<ReadonlyArray<PerpTrade>>>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValue([trade("101", 2), trade("100", 1)]);
    const feed = createTradesFeed(sub, load);
    const release = feed.retain("ETH");
    vi.advanceTimersByTime(10_000);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toMatchObject({ status: "failed", trades: [] });
    feed.retry("ETH");
    expect(feed.storeFor("ETH").getState().status).toBe("loading");
    await Promise.resolve();
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toMatchObject({
      status: "ready",
      lastPx: "101",
      direction: "up",
    });
    expect(load).toHaveBeenNthCalledWith(2, "ETH", expect.any(AbortSignal));
    release();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("同毫秒非单调 tid 的最后撮合决定 lastPx 与 direction", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("ETH");

    push("ETH", [trade("2404.6", 100, "buy", 757462), trade("2404.9", 100, "buy", 415625)]);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toMatchObject({ lastPx: "2404.9", direction: "up" });
    expect(
      feed
        .storeFor("ETH")
        .getState()
        .trades.map((item) => item.price.toFixed()),
    ).toEqual(["2404.9", "2404.6"]);

    release();
  });

  it("首次 retain 并发读取历史种子，成功后发布 ready", async () => {
    const { sub, callbacks } = makeSub();
    const loadRecentTrades = vi.fn().mockResolvedValue([trade("101", 2), trade("100", 1)]);
    const feed = createTradesFeed(sub, loadRecentTrades);

    const release = feed.retain("ETH");
    expect(callbacks.has("ETH")).toBe(true);
    expect(loadRecentTrades).toHaveBeenCalledWith("ETH", expect.any(AbortSignal));
    expect(feed.storeFor("ETH").getState()).toMatchObject({ status: "loading", trades: [] });

    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState()).toMatchObject({
        status: "ready",
        trades: [
          expect.objectContaining({ timestamp: 2 }),
          expect.objectContaining({ timestamp: 1 }),
        ],
      });
    });

    release();
  });

  it("历史成功为空发布 genuine empty，历史失败发布 failed", async () => {
    const emptySource = makeSub();
    const emptyFeed = createTradesFeed(emptySource.sub, async () => []);
    const releaseEmpty = emptyFeed.retain("ETH");
    await vi.waitFor(() => {
      flushFrame();
      expect(emptyFeed.storeFor("ETH").getState().status).toBe("empty");
    });

    const failedSource = makeSub();
    const failedFeed = createTradesFeed(failedSource.sub, async () => {
      throw new Error("seed unavailable");
    });
    const releaseFailed = failedFeed.retain("ETH");
    await vi.waitFor(() => {
      flushFrame();
      expect(failedFeed.storeFor("ETH").getState()).toMatchObject({ status: "failed", trades: [] });
    });

    releaseEmpty();
    releaseFailed();
  });

  it("WS 建连失败且尚无权威结果时发布 failed，迟到历史仍可恢复 ready", async () => {
    const { sub, fail } = makeSub();
    let resolveSeed: ((trades: ReadonlyArray<PerpTrade>) => void) | undefined;
    const seed = new Promise<ReadonlyArray<PerpTrade>>((resolve) => {
      resolveSeed = resolve;
    });
    const feed = createTradesFeed(sub, () => seed);
    const release = feed.retain("ETH");

    fail("ETH", new Error("ws unavailable"));
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toMatchObject({ status: "failed", trades: [] });

    resolveSeed?.([trade("101", 1)]);
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState()).toMatchObject({ status: "ready" });
    });

    release();
  });

  it("WS 先到时迟到历史只合并不覆盖，跨源按成交身份去重并保持最新在前", async () => {
    const { sub, push } = makeSub();
    let resolveSeed: ((trades: ReadonlyArray<PerpTrade>) => void) | undefined;
    const seed = new Promise<ReadonlyArray<PerpTrade>>((resolve) => {
      resolveSeed = resolve;
    });
    const feed = createTradesFeed(sub, () => seed);
    const release = feed.retain("ETH");

    push("ETH", [trade("102", 3), trade("103", 4)]);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toMatchObject({ status: "ready" });

    resolveSeed?.([trade("101", 2), trade("102", 3), trade("100", 1)]);
    await vi.waitFor(() => {
      flushFrame();
      expect(
        feed
          .storeFor("ETH")
          .getState()
          .trades.map((item) => item.price.toFixed()),
      ).toEqual(["103", "102", "101", "100"]);
    });

    release();
  });

  it("seed 失败后 WS 恢复为 ready；同 hash 的不同 tid 均保留", async () => {
    const { sub, push } = makeSub();
    const feed = createTradesFeed(sub, async () => {
      throw new Error("seed unavailable");
    });
    const release = feed.retain("ETH");
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState().status).toBe("failed");
    });

    push("ETH", [trade("100", 1), trade("101", 2)]);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toMatchObject({ status: "ready" });
    expect(feed.storeFor("ETH").getState().trades).toHaveLength(2);

    release();
  });

  it("failed 后 retry 同步回 loading，并只保留当前 coin 的单一订阅", async () => {
    const source = makeSub();
    const signals: AbortSignal[] = [];
    const loadRecentTrades = vi.fn((_coin: string, signal: AbortSignal) => {
      signals.push(signal);
      return Promise.reject(new Error("seed unavailable"));
    });
    const feed = createTradesFeed(source.sub, loadRecentTrades);
    const release = feed.retain("ETH");
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState().status).toBe("failed");
    });

    feed.retry("ETH");
    expect(feed.storeFor("ETH").getState().status).toBe("loading");
    expect(signals[0]?.aborted).toBe(true);
    expect(source.subscribeCount).toBe(2);
    expect(source.unsubscribeCount).toBe(1);
    expect(source.callbacks.size).toBe(1);

    feed.retry("ETH");
    expect(source.subscribeCount).toBe(2);
    expect(loadRecentTrades).toHaveBeenCalledTimes(2);

    release();
  });

  it("一帧内多批推送合并 flush 一次，且不丢条（追加流语义）", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("ETH");

    let notifications = 0;
    feed.storeFor("ETH").subscribe(() => {
      notifications += 1;
    });

    push("ETH", [trade("100", 1), trade("101", 2)]);
    push("ETH", [trade("102", 3)]);
    expect(notifications).toBe(0);

    flushFrame();
    expect(notifications).toBe(1); // 坍缩为一次通知
    const state = feed.storeFor("ETH").getState();
    // 不丢条：两批 3 笔全到，最新在前
    expect(state.trades.map((item) => item.price.toFixed())).toEqual(["102", "101", "100"]);
    expect(state.trades.map((t) => t.hash)).toEqual(["0xshared", "0xshared", "0xshared"]);

    release();
  });

  it("写侧派生 lastPx/direction（最新 vs 前一笔），滚动缓冲上限 50", () => {
    const { sub, push } = makeSub();
    const feed = createFeed(sub);
    const release = feed.retain("ETH");

    push("ETH", [trade("100", 1), trade("101", 2)]);
    flushFrame();
    let s = feed.storeFor("ETH").getState();
    expect(s.lastPx).toBe("101");
    expect(s.direction).toBe("up"); // 101 vs 100

    push("ETH", [trade("99.5", 3)]);
    flushFrame();
    s = feed.storeFor("ETH").getState();
    expect(s.lastPx).toBe("99.5");
    expect(s.direction).toBe("down"); // 99.5 vs 101

    // 上限 50：灌 60 笔只留最新 50
    push(
      "ETH",
      Array.from({ length: 60 }, (_, i) => trade(String(200 + i), 10 + i)),
    );
    flushFrame();
    s = feed.storeFor("ETH").getState();
    expect(s.trades).toHaveLength(50);
    expect(s.trades[0]?.price.toFixed()).toBe("259"); // 最新在前

    release();
  });

  it("per-coin 隔离：ETH 推送不动 BTC store；release 后重置回空", () => {
    const { sub, push, callbacks } = makeSub();
    const feed = createFeed(sub);
    const rEth = feed.retain("ETH");
    const rBtc = feed.retain("BTC");

    push("ETH", [trade("100", 1)]);
    flushFrame();
    expect(feed.storeFor("ETH").getState().trades).toHaveLength(1);
    expect(feed.storeFor("BTC").getState().trades).toHaveLength(0);

    rEth();
    expect(callbacks.has("ETH")).toBe(false); // 末个订阅者退订 WS
    expect(feed.storeFor("ETH").getState().trades).toHaveLength(0); // 重置防陈数据
    expect(callbacks.has("BTC")).toBe(true); // 不影响其他 coin

    rBtc();
  });
});

/** 假 bbo WS 源。 */
function makeBboSub() {
  const callbacks = new Map<string, (snapshot: BboSnapshot) => void>();
  const errorCallbacks = new Map<string, (error: unknown) => void>();
  const sub = {
    subscribeBbo: (
      coin: string,
      cb: (snapshot: BboSnapshot) => void,
      onError?: (error: unknown) => void,
    ) => {
      callbacks.set(coin, cb);
      if (onError) errorCallbacks.set(coin, onError);
      return () => {
        callbacks.delete(coin);
        errorCallbacks.delete(coin);
      };
    },
  } as unknown as PerpsSubscriptionRepository;
  return {
    sub,
    push: (coin: string, snapshot: BboSnapshot) => callbacks.get(coin)?.(snapshot),
    fail: (coin: string, error: unknown) => errorCallbacks.get(coin)?.(error),
  };
}

function bbo(bid: string, ask: string, time = 1): BboSnapshot {
  return { coin: "ETH", time, bid: { px: bid, sz: "1" }, ask: { px: ask, sz: "1" } };
}

describe("createBboFeed", () => {
  it("bbo channel 静默时用 full-precision l2Book 种子补首帧", async () => {
    const { sub } = makeBboSub();
    const feed = createBboFeed(sub, () => Promise.resolve(bbo("2451.9", "2452.0")));
    const release = feed.retain("ETH");

    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState().snapshot?.bid?.px).toBe("2451.9");
    });
    release();
  });

  it("WS 首帧先到就不再采用种子", async () => {
    const { sub, push } = makeBboSub();
    let resolveSeed: (snapshot: BboSnapshot) => void = () => undefined;
    const feed = createBboFeed(
      sub,
      () =>
        new Promise<BboSnapshot>((resolve) => {
          resolveSeed = resolve;
        }),
    );
    const release = feed.retain("ETH");

    push("ETH", bbo("2452.7", "2452.8", 2));
    flushFrame();
    resolveSeed(bbo("2451.9", "2452.0", 1));
    await Promise.resolve();
    await Promise.resolve();
    flushFrame();

    expect(feed.storeFor("ETH").getState().snapshot?.bid?.px).toBe("2452.7");
    release();
  });

  it("订阅失败时作废种子，不让 Chase 拿永不更新的参考价重定价", async () => {
    const { sub, fail } = makeBboSub();
    let resolveSeed: (snapshot: BboSnapshot) => void = () => undefined;
    const feed = createBboFeed(
      sub,
      () =>
        new Promise<BboSnapshot>((resolve) => {
          resolveSeed = resolve;
        }),
    );
    const release = feed.retain("ETH");

    fail("ETH", new Error("ws open failed"));
    flushFrame();
    resolveSeed(bbo("2451.9", "2452.0"));
    await Promise.resolve();
    await Promise.resolve();
    flushFrame();

    expect(feed.storeFor("ETH").getState().snapshot).toBeUndefined();
    release();
  });

  it("释放订阅时中止仍在飞的种子请求", () => {
    const { sub } = makeBboSub();
    let seedSignal: AbortSignal | undefined;
    const feed = createBboFeed(sub, (_coin, signal) => {
      seedSignal = signal;
      return new Promise<BboSnapshot>(() => undefined);
    });
    const release = feed.retain("ETH");

    expect(seedSignal?.aborted).toBe(false);
    release();
    expect(seedSignal?.aborted).toBe(true);
  });

  it("种子失败不影响后续 WS 帧", async () => {
    const { sub, push } = makeBboSub();
    const feed = createBboFeed(sub, () => Promise.reject(new Error("429")));
    const release = feed.retain("ETH");

    await Promise.resolve();
    await Promise.resolve();
    expect(feed.storeFor("ETH").getState().snapshot).toBeUndefined();

    push("ETH", bbo("2452.7", "2452.8", 2));
    flushFrame();
    expect(feed.storeFor("ETH").getState().snapshot?.ask?.px).toBe("2452.8");
    release();
  });
});
