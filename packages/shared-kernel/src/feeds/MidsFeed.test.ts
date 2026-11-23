/**
 * MidsFeed：rAF 合帧（一帧多推坍缩为一次通知）、retain/release 生命周期、
 * 停机保留最后一份 map（回屏不留空窗）、全量 map 忠实缓存（不 filter）。
 * rAF 用手动桩驱动，flush 时机完全确定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MidsFeed, type AllMids } from "./MidsFeed";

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
  vi.unstubAllGlobals();
  frameCb = null;
});

/** 驱动一帧：执行并清掉挂起的 rAF 回调。 */
function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

/** 假 WS 源：记录订阅次数，暴露推送入口。 */
function makeSource() {
  let push: ((mids: AllMids) => void) | undefined;
  let subscribes = 0;
  let unsubscribes = 0;
  return {
    subscribe: (cb: (mids: AllMids) => void) => {
      subscribes += 1;
      push = cb;
      return () => {
        unsubscribes += 1;
        push = undefined;
      };
    },
    push: (mids: AllMids) => push?.(mids),
    get subscribes() {
      return subscribes;
    },
    get unsubscribes() {
      return unsubscribes;
    },
  };
}

describe("MidsFeed", () => {
  it("全量缓存 raw map，不 filter：perps 裸 coin 与 spot @key 同存，各 context 按 key 取值", () => {
    const src = makeSource();
    const feed = new MidsFeed(src.subscribe);
    const release = feed.retain();

    src.push({ BTC: "95000", "@1035": "69.41" });
    flushFrame();

    const mids = feed.store.getState().mids;
    expect(mids["BTC"]).toBe("95000");
    expect(mids["@1035"]).toBe("69.41");

    release();
  });

  it("一帧内多条推送坍缩为一次 store 通知，且取最新值（latest-wins）", () => {
    const src = makeSource();
    const feed = new MidsFeed(src.subscribe);
    const release = feed.retain();

    let notifications = 0;
    feed.store.subscribe(() => {
      notifications += 1;
    });

    src.push({ BTC: "1" });
    src.push({ BTC: "2" });
    src.push({ BTC: "3" });
    expect(notifications).toBe(0); // 帧未到，不通知

    flushFrame();
    expect(notifications).toBe(1);
    expect(feed.store.getState().mids["BTC"]).toBe("3");

    release();
  });

  it("retain 两次只开一份 WS 订阅；全部 release 才退订", () => {
    const src = makeSource();
    const feed = new MidsFeed(src.subscribe);

    const r1 = feed.retain();
    const r2 = feed.retain();
    expect(src.subscribes).toBe(1);

    r1();
    expect(src.unsubscribes).toBe(0);

    r2();
    expect(src.unsubscribes).toBe(1);
  });

  it("release 幂等：同一个 release 调两次不重复扣 refcount", () => {
    const src = makeSource();
    const feed = new MidsFeed(src.subscribe);

    const r1 = feed.retain();
    const r2 = feed.retain();
    r1();
    r1(); // 幂等，不应把 r2 的份额也扣掉
    expect(src.unsubscribes).toBe(0);
    r2();
    expect(src.unsubscribes).toBe(1);
  });

  it("末个 release 后：取消挂起帧，但保留最后一份 map（回屏参考价不留空窗）", () => {
    const src = makeSource();
    const feed = new MidsFeed(src.subscribe);
    const release = feed.retain();

    src.push({ BTC: "1" });
    flushFrame();
    expect(feed.store.getState().mids["BTC"]).toBe("1");

    src.push({ BTC: "2" }); // 挂起未 flush
    release();

    expect(frameCb).toBeNull(); // cancelAnimationFrame 已调用
    // 最后一份留着：无展示消费者时视图读接收层，挂起未 flush 的那帧也已收到，不丢。
    expect(feed.store.getState().mids).toEqual({ BTC: "2" });

    // re-retain 立刻还能读到旧值，新推送照常覆盖。
    const release2 = feed.retain();
    expect(src.subscribes).toBe(2);
    expect(feed.store.getState().mids["BTC"]).toBe("2");
    src.push({ ETH: "9" });
    flushFrame();
    expect(feed.store.getState().mids).toEqual({ ETH: "9" });
    release2();
  });

  it("仅业务需求时保留接收值但不发布展示，最后需求释放才退订", () => {
    const src = makeSource();
    const feed = new MidsFeed(src.subscribe);
    const releaseBusiness = feed.retain({ display: false });

    src.push({ BTC: "1" });
    expect(frameCb).toBeNull();
    expect(feed.received.getState().mids).toEqual({ BTC: "1" });
    // 无展示消费者时视图读接收层：新挂载的展示方首帧就有值。
    expect(feed.store.getState().mids).toEqual({ BTC: "1" });

    // 展示需求 0→1 当场对齐，不等下一帧。
    const releaseDisplay = feed.retain();
    expect(src.subscribes).toBe(1);
    expect(feed.store.getState().mids).toEqual({ BTC: "1" });

    releaseDisplay();
    expect(src.unsubscribes).toBe(0);
    src.push({ BTC: "2" });
    expect(frameCb).toBeNull();
    releaseBusiness();
    expect(src.unsubscribes).toBe(1);
  });
});

it("接收先于展示，旧订阅的迟到回调不能污染重新 retain 的输入", () => {
  const callbacks: Array<(mids: AllMids) => void> = [];
  const feed = new MidsFeed((callback) => {
    callbacks.push(callback);
    return () => undefined;
  });
  const first = feed.retain();
  callbacks[0]!({ "@1035": "25" });
  expect(feed.received.getState().mids).toEqual({ "@1035": "25" });
  expect(feed.store.getState().mids).toEqual({});
  first();
  // release 不再擦 map（回屏参考价不留空窗）；隔离旧订阅靠的是 generation，不是清空。
  expect(feed.received.getState().mids).toEqual({ "@1035": "25" });
  const second = feed.retain();
  callbacks[1]!({ "@1035": "30" });
  callbacks[0]!({ "@1035": "999" });
  expect(feed.received.getState().mids).toEqual({ "@1035": "30" });
  flushFrame();
  expect(feed.store.getState().mids).toEqual({ "@1035": "30" });
  second();
});

it("freshness 转述注入的 transport 源（ADR-0324）；缺省恒 fresh", () => {
  let snapshot: "fresh" | "stale" | "lost" = "stale";
  const listeners = new Set<() => void>();
  const feed = new MidsFeed(() => () => undefined, {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const onChange = vi.fn();
  feed.freshness.subscribe(onChange);
  expect(feed.freshness.getSnapshot()).toBe("stale");
  snapshot = "fresh";
  for (const listener of listeners) listener();
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(feed.freshness.getSnapshot()).toBe("fresh");

  expect(new MidsFeed(() => () => undefined).freshness.getSnapshot()).toBe("fresh");
});
