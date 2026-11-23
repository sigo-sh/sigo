/**
 * spotAccountFeed：WS ↔ HTTP 兜底互斥（两条源口径不同，SIGLA-702）、按 transport 新鲜度接管（ADR-0324）、rAF 合帧、
 * retain/release 生命周期、写后回读语义、连续失败才判错。
 * rAF 与定时器都用手动桩驱动，时序完全确定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address, FeedFreshness } from "@sigla/shared-kernel";

import type { SpotAccountStateFields } from "../../domain/account/SpotAccountState";
import { SpotAccountFeed, type SpotAccountFeedDeps } from "./spotAccountFeed";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.useFakeTimers();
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

/** 让在途 promise 落地（HTTP 桩是立即 resolve 的 microtask）。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function fields(total: string, hold = "0"): SpotAccountStateFields {
  return {
    balances: [{ coin: "USDC", token: 0, total, hold, entryNtl: "0" }],
    tokenToPortfolioBorrowRatio: [],
  };
}

function makeDeps() {
  let push: ((state: SpotAccountStateFields) => void) | undefined;
  let fail: ((error: unknown) => void) | undefined;
  let subscribes = 0;
  let unsubscribes = 0;
  let loads = 0;
  let nextLoad: () => Promise<SpotAccountStateFields> = () => Promise.resolve(fields("223.80"));
  /** 假 transport.freshnessOf：手动切换。 */
  let freshness: FeedFreshness = "fresh";
  const freshnessListeners = new Set<() => void>();

  const deps: SpotAccountFeedDeps = {
    subscribe: (_address, cb, onError) => {
      subscribes += 1;
      push = cb;
      fail = onError;
      return () => {
        unsubscribes += 1;
        push = undefined;
        fail = undefined;
      };
    },
    freshness: () => ({
      getSnapshot: () => freshness,
      subscribe: (listener) => {
        freshnessListeners.add(listener);
        return () => freshnessListeners.delete(listener);
      },
    }),
    load: () => {
      loads += 1;
      return nextLoad();
    },
    network: "testnet",
  };

  return {
    deps,
    push: (state: SpotAccountStateFields) => push?.(state),
    fail: (error: unknown) => fail?.(error),
    setFreshness: (next: FeedFreshness) => {
      freshness = next;
      for (const listener of [...freshnessListeners]) listener();
    },
    setLoad: (next: () => Promise<SpotAccountStateFields>) => {
      nextLoad = next;
    },
    get subscribes() {
      return subscribes;
    },
    get unsubscribes() {
      return unsubscribes;
    },
    get loads() {
      return loads;
    },
  };
}

describe("SpotAccountFeed", () => {
  it("WS 帧一帧解码一次，rAF 合帧：一帧内多条推送只通知一次", async () => {
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);
    await settle();

    let notifications = 0;
    feed.storeFor(USER).subscribe(() => {
      notifications += 1;
    });

    src.push(fields("1"));
    src.push(fields("2"));
    src.push(fields("3"));
    flushFrame();

    expect(notifications).toBe(1);
    const state = feed.storeFor(USER).getState();
    expect(state.account?.balances[0]?.total.toFixed()).toBe("3");
    expect(state.freshness).toBe("fresh");
    expect(state.isLoading).toBe(false);

    release();
  });

  it("🔴 WS 接管后丢弃在途 HTTP 结果：口径不同，落地即把权威值盖成旧数", async () => {
    const src = makeDeps();
    let resolveLoad: ((state: SpotAccountStateFields) => void) | undefined;
    src.setLoad(
      () =>
        new Promise<SpotAccountStateFields>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);

    // WS 先到，更旧的在途 HTTP 后落地——不得倒退。
    src.push(fields("243.3018202", "19.521375"));
    flushFrame();
    resolveLoad?.(fields("223.8019942"));
    await settle();
    flushFrame();

    expect(feed.storeFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe(
      "243.3018202",
    );

    release();
  });

  it("spotState 掉出 fresh 即退回 HTTP 兜底，并按 60s 续摊", async () => {
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);
    await settle();
    expect(src.loads).toBe(1); // 冷启动立刻拉一份，不空等 WS 首帧

    src.push(fields("243"));
    flushFrame();
    expect(feed.storeFor(USER).getState().freshness).toBe("fresh");

    src.setFreshness("stale");
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().freshness).toBe("stale");
    expect(src.loads).toBe(2);

    vi.advanceTimersByTime(60_000);
    await settle();
    expect(src.loads).toBe(3);

    release();
  });

  it("订阅被上游拒收：不静默吞掉，退回 HTTP 兜底", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);
    await settle();

    src.push(fields("243"));
    flushFrame();
    // transport 对非瞬时失效先置 lost 再回调 onError（ADR-0324 决定 2）。
    src.setFreshness("lost");
    src.fail(new Error("Error parsing JSON into valid websocket request"));
    await settle();
    flushFrame();

    expect(warn).toHaveBeenCalled();
    expect(feed.storeFor(USER).getState().freshness).toBe("lost");
    expect(feed.storeFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe("223.8");

    release();
    warn.mockRestore();
  });

  it("连续失败到第 3 次才判错；成功一帧即清除", async () => {
    const src = makeDeps();
    src.setLoad(() => Promise.reject(new Error("429")));
    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);

    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().isError).toBe(false);

    vi.advanceTimersByTime(1_000);
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().isError).toBe(false);

    vi.advanceTimersByTime(2_000);
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().isError).toBe(true);
    expect(feed.storeFor(USER).getState().isLoading).toBe(false);

    src.push(fields("243"));
    flushFrame();
    expect(feed.storeFor(USER).getState().isError).toBe(false);

    release();
  });

  it("refresh：WS 在推帧时不打 HTTP；WS 已死时立刻回读并把失败交给调用方", async () => {
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);
    await settle();
    const afterOpen = src.loads;

    src.push(fields("243"));
    flushFrame();
    await feed.refresh(USER);
    expect(src.loads).toBe(afterOpen); // WS 在推帧，写后回读不打 HTTP

    src.setFreshness("lost");
    src.fail(new Error("dead"));
    await settle();
    const afterFallback = src.loads;

    src.setLoad(() => Promise.reject(new Error("boom")));
    await expect(feed.refresh(USER)).rejects.toThrow("boom");
    expect(src.loads).toBe(afterFallback + 1);

    release();
  });

  it("retain 多份共享一份订阅；全部 release 后退订，但保留最后一份余额（ADR-0149，切回不闪骨架）", async () => {
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const r1 = feed.retain(USER);
    const r2 = feed.retain(USER);
    expect(src.subscribes).toBe(1);

    src.push(fields("243"));
    flushFrame();
    expect(feed.storeFor(USER).getState().account).toBeDefined();

    r1();
    expect(src.unsubscribes).toBe(0);
    r2();
    expect(src.unsubscribes).toBe(1);
    expect(feed.storeFor(USER).getState()).toMatchObject({
      isLoading: false,
      isError: false,
      freshness: "stale",
    });
    expect(feed.storeFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe("243");
  });

  it("display:false 的业务持有者读 received，不驱动展示合帧", async () => {
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const releaseBusiness = feed.retain(USER, { display: false });
    await settle();

    src.push(fields("243"));
    expect(frameCb).toBeNull();
    expect(feed.receivedFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe("243");
    // 无展示消费者时视图读接收层：新挂载的展示方首帧就有值。
    expect(feed.storeFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe("243");

    // 展示需求 0→1 当场对齐，不等下一帧。
    const releaseDisplay = feed.retain(USER);
    expect(src.subscribes).toBe(1);
    expect(feed.storeFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe("243");

    releaseDisplay();
    releaseBusiness();
  });

  it("🔴 SIGLA-704：帧整份替换——缺 PM 字段即 PM 不可用，不残留上一帧的风险值", async () => {
    const src = makeDeps();
    // HTTP 首屏快照带 PM 字段（PM 账户下 `spotClearinghouseState` 与 WS `spotState` 都下发）。
    src.setLoad(() =>
      Promise.resolve({
        balances: [
          { coin: "USDC", token: 0, total: "243.3018202", hold: "19.521375", entryNtl: "0" },
        ],
        portfolioMarginRatio: "0.81234",
        tokenToPortfolioBorrowRatio: [[0, "1.2"]],
      }),
    );

    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().account?.portfolioMarginRatio?.toFixed()).toBe("0.81234");

    // 两源同口径、每帧全量：缺 PM 字段 = 账户此刻没有 PM 数据（如切出 PM），不得沿用旧值。
    src.push(fields("244"));
    flushFrame();

    expect(feed.storeFor(USER).getState().account?.portfolioMarginRatio).toBeUndefined();
    expect(feed.storeFor(USER).getState().account?.portfolioBorrowRatios.size).toBe(0);
    expect(feed.storeFor(USER).getState().account?.balances[0]?.total.toFixed()).toBe("244");

    release();
  });

  it("SIGLA-1075：与上一帧逐字相同的快照沿用上一份读模型，余额数组身份不变", async () => {
    const src = makeDeps();
    const feed = new SpotAccountFeed(src.deps);
    const release = feed.retain(USER);
    await settle();

    src.push(fields("1"));
    flushFrame();
    const first = feed.storeFor(USER).getState().account;

    src.push(fields("1"));
    flushFrame();
    expect(feed.storeFor(USER).getState().account).toBe(first);

    src.push(fields("1", "0.5"));
    flushFrame();
    const changed = feed.storeFor(USER).getState().account;
    expect(changed).not.toBe(first);
    expect(changed?.balances[0]?.hold.toFixed()).toBe("0.5");

    release();
  });
});
