import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSeededTradesFeed, type SeededTradesStatus } from "./createSeededTradesFeed";

interface Trade {
  readonly px: string;
  readonly time: number;
  readonly tid: number;
}

interface State {
  readonly status: SeededTradesStatus;
  readonly trades: ReadonlyArray<Trade>;
}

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

function trade(px: string, time: number, tid = time): Trade {
  return { px, time, tid };
}

function makeSource() {
  const attempts: Array<{
    active: boolean;
    fail: (error: unknown) => void;
    push: (trades: ReadonlyArray<Trade>) => void;
  }> = [];
  let unsubscribes = 0;
  return {
    subscribe: (
      _coin: string,
      onTrades: (trades: ReadonlyArray<Trade>) => void,
      onError: (error: unknown) => void,
    ) => {
      const attempt = { active: true, fail: onError, push: onTrades };
      attempts.push(attempt);
      return () => {
        attempt.active = false;
        unsubscribes += 1;
      };
    },
    push: (trades: ReadonlyArray<Trade>) => attempts.at(-1)?.push(trades),
    fail: (error: unknown) => attempts.at(-1)?.fail(error),
    pushAttempt: (index: number, trades: ReadonlyArray<Trade>) => attempts[index]?.push(trades),
    failAttempt: (index: number, error: unknown) => attempts[index]?.fail(error),
    get activeSubscriptions() {
      return attempts.filter((attempt) => attempt.active).length;
    },
    get subscribes() {
      return attempts.length;
    },
    get unsubscribes() {
      return unsubscribes;
    },
  };
}

function createFeed(
  source: ReturnType<typeof makeSource>,
  load: (coin: string, signal: AbortSignal) => Promise<ReadonlyArray<Trade>>,
  firstResultTimeoutMs?: number,
) {
  return createSeededTradesFeed<Trade, State>({
    initial: () => ({ status: "loading", trades: [] }),
    subscribe: source.subscribe,
    load,
    maxItems: 3,
    ...(firstResultTimeoutMs === undefined ? {} : { firstResultTimeoutMs }),
    project: (_previous, status, trades) => ({ status, trades }),
  });
}

describe("createSeededTradesFeed", () => {
  it("两路均挂起时默认十秒后失败，底层请求仍可接收迟到 seed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const source = makeSource();
    let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
    let signal: AbortSignal | undefined;
    const feed = createFeed(source, (_coin, abortSignal) => {
      signal = abortSignal;
      return new Promise((resolve) => {
        resolveSeed = resolve;
      });
    });
    const release = feed.retain("ETH");

    vi.advanceTimersByTime(9_999);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("loading");
    vi.advanceTimersByTime(1);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "failed", trades: [] });
    expect(signal?.aborted).toBe(false);

    resolveSeed?.([trade("101", 1)]);
    await Promise.resolve();
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "ready", trades: [trade("101", 1)] });
    release();
  });

  it("订阅源明确回调空 WS 批次时发布 empty 并停止截止计时", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const source = makeSource();
    const feed = createFeed(source, () => new Promise(() => undefined));
    const release = feed.retain("ETH");

    source.push([]);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "empty", trades: [] });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("empty");

    release();
  });

  it.each(["seed-empty", "WS-empty", "WS-trades"])("截止后迟到 %s 恢复权威状态", async (result) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const source = makeSource();
    let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
    const feed = createFeed(
      source,
      () =>
        new Promise((resolve) => {
          resolveSeed = resolve;
        }),
      100,
    );
    const release = feed.retain("ETH");
    vi.advanceTimersByTime(100);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("failed");

    if (result === "seed-empty") resolveSeed?.([]);
    else source.push(result === "WS-empty" ? [] : [trade("102", 2)]);
    await Promise.resolve();
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({
      status: result === "WS-trades" ? "ready" : "empty",
      trades: result === "WS-trades" ? [trade("102", 2)] : [],
    });
    release();
  });

  it.each(["seed-empty", "seed-trades", "WS-empty", "WS-trades"])(
    "%s 先于截止但尚未展示合帧，不会回到 failed",
    async (result) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const source = makeSource();
      let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
      const feed = createFeed(
        source,
        () =>
          new Promise((resolve) => {
            resolveSeed = resolve;
          }),
        100,
      );
      const release = feed.retain("ETH");
      vi.advanceTimersByTime(99);
      const trades = result.endsWith("empty") ? [] : [trade("103", 3)];
      if (result.startsWith("seed")) resolveSeed?.(trades);
      else source.push(trades);
      await Promise.resolve();
      vi.advanceTimersByTime(1);
      flushFrame();
      expect(feed.storeFor("ETH").getState()).toEqual({
        status: trades.length ? "ready" : "empty",
        trades,
      });
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(100);
      flushFrame();
      expect(feed.storeFor("ETH").getState().status).toBe(trades.length ? "ready" : "empty");
      release();
    },
  );

  it("release 清除旧计时，重新 retain 从完整截止时长起步", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const source = makeSource();
    const feed = createFeed(source, () => new Promise(() => undefined), 100);
    const release = feed.retain("ETH");
    vi.advanceTimersByTime(50);
    release();
    expect(vi.getTimerCount()).toBe(0);
    const releaseAgain = feed.retain("ETH");
    vi.advanceTimersByTime(50);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("loading");
    vi.advanceTimersByTime(50);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("failed");
    releaseAgain();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("错误后 retry 和显式 restart 都清除旧截止计时并重开完整等待期", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const source = makeSource();
    const feed = createFeed(source, () => new Promise(() => undefined), 100);
    const release = feed.retain("ETH");
    vi.advanceTimersByTime(50);
    source.fail(new Error("ws unavailable"));
    flushFrame();
    feed.retry("ETH");
    vi.advanceTimersByTime(50);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("loading");
    feed.restart("ETH");
    vi.advanceTimersByTime(99);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("loading");
    vi.advanceTimersByTime(1);
    flushFrame();
    expect(feed.storeFor("ETH").getState().status).toBe("failed");
    expect(source.subscribes).toBe(3);
    expect(source.activeSubscriptions).toBe(1);
    release();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("同毫秒非单调 tid 的 WS 快照按撮合序逆序展示", () => {
    const source = makeSource();
    const feed = createFeed(source, () => new Promise(() => undefined));
    const release = feed.retain("ETH");

    source.push([
      trade("2404.6", 100, 240192430365420),
      trade("2404.9", 100, 272701826634320),
      trade("2405", 100, 61609616424778),
    ]);
    flushFrame();
    expect(
      feed
        .storeFor("ETH")
        .getState()
        .trades.map((item) => item.px),
    ).toEqual(["2405", "2404.9", "2404.6"]);

    release();
  });

  it.each(["seed-first", "WS-first"])("%s 与另一来源合并后保持同毫秒撮合序", async (order) => {
    const source = makeSource();
    let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
    const feed = createFeed(
      source,
      () =>
        new Promise((resolve) => {
          resolveSeed = resolve;
        }),
    );
    const release = feed.retain("ETH");
    const first = trade("2404.6", 100, 757462);
    const second = trade("2404.9", 100, 415625);

    if (order === "seed-first") {
      resolveSeed?.([second, first]);
      await vi.waitFor(() => {
        flushFrame();
        expect(feed.storeFor("ETH").getState().trades).toEqual([second, first]);
      });
    }
    source.push([first, second]);
    flushFrame();
    resolveSeed?.([second, first]);
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState()).toEqual({ status: "ready", trades: [second, first] });
    });

    release();
  });

  it("同毫秒跨帧新成交前插，重复回放与迟到 seed 不搬动旧成交", async () => {
    const source = makeSource();
    let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
    const feed = createFeed(
      source,
      () =>
        new Promise((resolve) => {
          resolveSeed = resolve;
        }),
    );
    const release = feed.retain("ETH");
    const first = trade("2404.6", 100, 757462);
    const second = trade("2404.9", 100, 415625);
    const third = trade("2405", 100, 295490);

    source.push([first, second]);
    flushFrame();
    source.push([first, second, third]);
    flushFrame();
    source.push([first, second]);
    flushFrame();
    expect(feed.storeFor("ETH").getState().trades).toEqual([third, second, first]);

    resolveSeed?.([second, first]);
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState().trades).toEqual([third, second, first]);
    });

    release();
  });

  it("REST 仅播种同毫秒组后半段，完整 WS 快照补齐旧成交不会改最后撮合", async () => {
    const source = makeSource();
    const first = trade("2404.6", 100, 757462);
    const second = trade("2404.9", 100, 415625);
    const third = trade("2405", 100, 295490);
    const feed = createFeed(source, async () => [third, second]);
    const release = feed.retain("ETH");
    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState().trades).toEqual([third, second]);
    });

    source.push([first, second, third]);
    flushFrame();
    expect(feed.storeFor("ETH").getState().trades).toEqual([third, second, first]);

    release();
  });

  it.each(["REST", "WS"])(
    "迟到 %s 同毫秒部分组按已知成交定位，保留更晚成交与上限",
    async (sourceType) => {
      const source = makeSource();
      let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
      const feed = createFeed(
        source,
        () =>
          new Promise((resolve) => {
            resolveSeed = resolve;
          }),
      );
      const release = feed.retain("ETH");
      const first = trade("2404.6", 100, 757462);
      const second = trade("2404.9", 100, 415625);
      const third = trade("2405", 100, 295490);
      const fourth = trade("2406", 100, 93182);
      source.push([first, second, fourth]);
      flushFrame();

      if (sourceType === "REST") resolveSeed?.([third, second, first]);
      else source.push([first, second, third]);
      await vi.waitFor(() => {
        flushFrame();
        expect(feed.storeFor("ETH").getState().trades).toEqual([fourth, third, second]);
      });

      release();
    },
  );

  it("WS-first 与迟到 seed 按 time + tid 去重排序，并执行上限", async () => {
    const source = makeSource();
    let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
    const feed = createFeed(
      source,
      () =>
        new Promise((resolve) => {
          resolveSeed = resolve;
        }),
    );
    const release = feed.retain("ETH");

    source.push([trade("103", 3), trade("104", 4)]);
    flushFrame();
    resolveSeed?.([trade("103", 3), trade("102", 2), trade("101", 1)]);

    await vi.waitFor(() => {
      flushFrame();
      expect(feed.storeFor("ETH").getState()).toEqual({
        status: "ready",
        trades: [trade("104", 4), trade("103", 3), trade("102", 2)],
      });
    });

    release();
  });

  it("WS error 在无数据时发布 failed，后续 WS 数据恢复 ready", () => {
    const source = makeSource();
    const feed = createFeed(source, () => new Promise(() => undefined));
    const release = feed.retain("ETH");

    source.fail(new Error("ws unavailable"));
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "failed", trades: [] });

    source.push([trade("101", 1)]);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({
      status: "ready",
      trades: [trade("101", 1)],
    });

    release();
  });

  it("failed 后显式 retry 取消旧 attempt，重复调用不并行且迟到事件不污染新 attempt", async () => {
    const source = makeSource();
    const seeds: Array<{
      readonly signal: AbortSignal;
      readonly resolve: (trades: ReadonlyArray<Trade>) => void;
    }> = [];
    const load = vi.fn(
      (_coin: string, signal: AbortSignal) =>
        new Promise<ReadonlyArray<Trade>>((resolve) => {
          seeds.push({ signal, resolve });
        }),
    );
    const feed = createFeed(source, load);
    const release = feed.retain("ETH");

    source.failAttempt(0, new Error("ws unavailable"));
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "failed", trades: [] });

    feed.retry("ETH");
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "loading", trades: [] });
    expect(seeds[0]?.signal.aborted).toBe(true);
    expect(source.subscribes).toBe(2);
    expect(source.unsubscribes).toBe(1);
    expect(source.activeSubscriptions).toBe(1);
    expect(load).toHaveBeenCalledTimes(2);

    feed.retry("ETH");
    expect(source.subscribes).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);

    source.pushAttempt(0, [trade("stale-ws", 3)]);
    source.failAttempt(0, new Error("stale failure"));
    seeds[0]?.resolve([trade("stale-seed", 4)]);
    await Promise.resolve();
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "loading", trades: [] });

    source.pushAttempt(1, [trade("fresh", 5)]);
    flushFrame();
    expect(feed.storeFor("ETH").getState()).toEqual({
      status: "ready",
      trades: [trade("fresh", 5)],
    });
    expect(source.activeSubscriptions).toBe(1);

    release();
  });

  it("release 后忽略迟到 seed，并退订、重置 store", async () => {
    const source = makeSource();
    let resolveSeed: ((trades: ReadonlyArray<Trade>) => void) | undefined;
    const feed = createFeed(
      source,
      () =>
        new Promise((resolve) => {
          resolveSeed = resolve;
        }),
    );
    const release = feed.retain("ETH");

    release();
    resolveSeed?.([trade("101", 1)]);
    await Promise.resolve();
    flushFrame();

    expect(source.unsubscribes).toBe(1);
    expect(feed.storeFor("ETH").getState()).toEqual({ status: "loading", trades: [] });
  });
});
