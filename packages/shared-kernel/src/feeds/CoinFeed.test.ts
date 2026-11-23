/**
 * CoinFeed：per-coin keyed store 注册表的 refcount 生命周期——
 * 首个 retain 接线 open、末个 release teardown + 重置 state、release 幂等、per-coin 隔离、
 * storeFor 惰性建 store。open 用同步桩，断言完全确定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CoinFeed } from "./CoinFeed";
import type { FreshnessSource } from "./freshness";

interface S {
  readonly v: number;
}

/** 记录 open/teardown 调用的桩工厂。 */
function makeFeed() {
  const opened: string[] = [];
  const torndown: string[] = [];
  const feed = new CoinFeed<S>({
    initial: () => ({ v: 0 }),
    open: (coin, store) => {
      opened.push(coin);
      store.setState({ v: 1 });
      return () => {
        torndown.push(coin);
      };
    },
  });
  return { feed, opened, torndown };
}

describe("CoinFeed", () => {
  it("首个 retain 接线 open，写入 store", () => {
    const { feed, opened } = makeFeed();
    const release = feed.retain("BTC");
    expect(opened).toEqual(["BTC"]);
    expect(feed.storeFor("BTC").getState().v).toBe(1);
    release();
  });

  it("retain 两次只 open 一次；末个 release 才 teardown 并重置 state", () => {
    const { feed, opened, torndown } = makeFeed();
    const r1 = feed.retain("BTC");
    const r2 = feed.retain("BTC");
    expect(opened).toEqual(["BTC"]); // 只接线一次

    r1();
    expect(torndown).toEqual([]); // 还有 ref

    r2();
    expect(torndown).toEqual(["BTC"]); // 末个 release teardown
    expect(feed.storeFor("BTC").getState().v).toBe(0); // 重置回 initial
  });

  it("release 幂等：同一 release 调两次不重复扣 refcount", () => {
    const { feed, torndown } = makeFeed();
    const r1 = feed.retain("BTC");
    const r2 = feed.retain("BTC");
    r1();
    r1(); // 幂等
    expect(torndown).toEqual([]);
    r2();
    expect(torndown).toEqual(["BTC"]);
  });

  it("per-coin 隔离：BTC 与 ETH 各自独立 store + refcount", () => {
    const { feed, opened, torndown } = makeFeed();
    const rBtc = feed.retain("BTC");
    const rEth = feed.retain("ETH");
    expect(opened).toEqual(["BTC", "ETH"]);

    rBtc();
    expect(torndown).toEqual(["BTC"]);
    expect(feed.storeFor("ETH").getState().v).toBe(1); // ETH 不受影响

    rEth();
  });

  it("storeFor 惰性建 store，幂等返回同一引用", () => {
    const { feed } = makeFeed();
    const a = feed.storeFor("BTC");
    const b = feed.storeFor("BTC");
    expect(a).toBe(b);
  });
});

/** graceMs 档：零引用先进 idle，宽限期到才 released。 */
function makeGraceFeed(graceMs: number) {
  const opened: string[] = [];
  const torndown: string[] = [];
  const feed = new CoinFeed<S>({
    initial: () => ({ v: 0 }),
    graceMs,
    open: (coin, store) => {
      opened.push(coin);
      store.setState({ v: 1 });
      return () => {
        torndown.push(coin);
      };
    },
  });
  return { feed, opened, torndown };
}

describe("CoinFeed 宽限期", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("宽限期内 re-retain：不重开、不 teardown、state 原样续上", () => {
    const { feed, opened, torndown } = makeGraceFeed(10_000);
    feed.retain("BTC")();

    vi.advanceTimersByTime(9_999);
    expect(torndown).toEqual([]);
    expect(feed.storeFor("BTC").getState().v).toBe(1);

    const release = feed.retain("BTC");
    vi.advanceTimersByTime(60_000);

    expect(opened).toEqual(["BTC"]);
    expect(torndown).toEqual([]);
    expect(feed.storeFor("BTC").getState().v).toBe(1);
    release();
  });

  it("宽限期到才 teardown 并重置 state", () => {
    const { feed, torndown } = makeGraceFeed(10_000);
    feed.retain("BTC")();

    vi.advanceTimersByTime(10_000);

    expect(torndown).toEqual(["BTC"]);
    expect(feed.storeFor("BTC").getState().v).toBe(0);
  });

  it("graceMs 默认 0：零引用即刻 teardown（历史行为不变）", () => {
    const { feed, torndown } = makeFeed();
    feed.retain("BTC")();
    expect(torndown).toEqual(["BTC"]);
    expect(feed.storeFor("BTC").getState().v).toBe(0);
  });

  it("展示需求不吃宽限期：release 当场停刷，re-retain 当场恢复", () => {
    const displayActive: boolean[] = [];
    const feed = new CoinFeed<S>({
      initial: () => ({ v: 0 }),
      graceMs: 10_000,
      open: (_coin, _store, _received, display) => {
        displayActive.push(display.isActive());
        const off = display.subscribe(() => displayActive.push(display.isActive()));
        return off;
      },
    });

    const release = feed.retain("BTC");
    release();
    expect(displayActive).toEqual([true, false]);

    feed.retain("BTC");
    expect(displayActive).toEqual([true, false, true]);
  });

  it("closeIdle 穿透宽限期，立即结清", () => {
    const { feed, torndown } = makeGraceFeed(10_000);
    feed.retain("BTC")();

    feed.closeIdle();

    expect(torndown).toEqual(["BTC"]);
    expect(feed.storeFor("BTC").getState().v).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(torndown).toEqual(["BTC"]);
  });
});

describe("CoinFeed 新鲜度源", () => {
  it("同 coin 交回同一句柄（工厂只调一次），供 useSyncExternalStore 跨 render 稳定订阅", () => {
    const factory = vi.fn((_coin: string): FreshnessSource => ({
      getSnapshot: () => "fresh",
      subscribe: () => () => undefined,
    }));
    const feed = new CoinFeed<S>({
      initial: () => ({ v: 0 }),
      open: () => () => undefined,
      freshness: factory,
    });

    const btc = feed.freshnessFor("BTC");

    expect(feed.freshnessFor("BTC")).toBe(btc);
    expect(feed.freshnessFor("ETH")).not.toBe(btc);
    expect(factory.mock.calls.map(([coin]) => coin)).toEqual(["BTC", "ETH"]);
  });
});
