/**
 * SnapshotFeed：单 channel 全量快照 feed 的中立原语。
 * 覆盖 reduce 落 store、rAF 合帧坍缩、retain refcount、display 需求闸、
 * 停机保留最后一份快照、迟到回调的 generation 隔离。
 * state 刻意用非 map 形态（`{ count, label }`），证明原语对 state 形状零假设。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SnapshotFeed } from "./SnapshotFeed";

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

interface CountState {
  readonly count: number;
  readonly label: string;
}

/** 假 WS 源：记录订阅次数，暴露推送入口。 */
function makeSource() {
  let push: ((value: number) => void) | undefined;
  let subscribes = 0;
  let unsubscribes = 0;
  return {
    subscribe: (cb: (value: number) => void) => {
      subscribes += 1;
      push = cb;
      return () => {
        unsubscribes += 1;
        push = undefined;
      };
    },
    push: (value: number) => push?.(value),
    get subscribes() {
      return subscribes;
    },
    get unsubscribes() {
      return unsubscribes;
    },
  };
}

function makeFeed(src: ReturnType<typeof makeSource>): SnapshotFeed<number, CountState> {
  return new SnapshotFeed<number, CountState>({
    initial: () => ({ count: 0, label: "" }),
    subscribe: src.subscribe,
    reduce: (value) => ({ count: value, label: `#${String(value)}` }),
  });
}

describe("SnapshotFeed", () => {
  it("reduce 出整个 state 快照，replace 语义（不与旧 state 合并）", () => {
    const src = makeSource();
    const feed = makeFeed(src);
    const release = feed.retain();

    src.push(7);
    flushFrame();

    expect(feed.store.getState()).toEqual({ count: 7, label: "#7" });
    release();
  });

  it("一帧内多条推送坍缩为一次 store 通知，且取最新值（latest-wins）", () => {
    const src = makeSource();
    const feed = makeFeed(src);
    const release = feed.retain();

    let notifications = 0;
    feed.store.subscribe(() => {
      notifications += 1;
    });

    src.push(1);
    src.push(2);
    src.push(3);
    expect(notifications).toBe(0); // 帧未到，不通知

    flushFrame();
    expect(notifications).toBe(1);
    expect(feed.store.getState().count).toBe(3);

    release();
  });

  it("retain 两次只开一份订阅；全部 release 才退订，release 幂等", () => {
    const src = makeSource();
    const feed = makeFeed(src);

    const r1 = feed.retain();
    const r2 = feed.retain();
    expect(src.subscribes).toBe(1);

    r1();
    r1(); // 幂等：不该把 r2 的份额也扣掉
    expect(src.unsubscribes).toBe(0);

    r2();
    expect(src.unsubscribes).toBe(1);
  });

  it("末个 release 取消挂起帧但保留最后一份快照，re-retain 立刻可读", () => {
    const src = makeSource();
    const feed = makeFeed(src);
    const release = feed.retain();

    src.push(1);
    flushFrame();
    src.push(2); // 挂起未 flush
    release();

    expect(frameCb).toBeNull();
    // 最后一份留着：无展示消费者时视图读接收层，挂起未 flush 的那帧也已收到，不丢。
    expect(feed.store.getState().count).toBe(2);

    const again = feed.retain();
    expect(src.subscribes).toBe(2);
    expect(feed.store.getState().count).toBe(2);
    again();
  });

  it("仅业务需求（display:false）时接收但不发布展示，最后一个需求释放才退订", () => {
    const src = makeSource();
    const feed = makeFeed(src);
    const releaseBusiness = feed.retain({ display: false });

    src.push(1);
    expect(frameCb).toBeNull();
    expect(feed.received.getState().count).toBe(1);
    // 无展示消费者时视图读接收层：新挂载的展示方首帧就拿到业务持有者早已收到的值。
    expect(feed.store.getState().count).toBe(1);

    // 展示需求 0→1 当场对齐，不等下一帧。
    const releaseDisplay = feed.retain();
    expect(src.subscribes).toBe(1);
    expect(feed.store.getState().count).toBe(1);

    releaseDisplay();
    expect(src.unsubscribes).toBe(0);
    src.push(2);
    expect(frameCb).toBeNull(); // 展示需求已归零，不再排帧

    releaseBusiness();
    expect(src.unsubscribes).toBe(1);
  });

  it("旧订阅的迟到回调不污染重新 retain 的输入（generation 隔离）", () => {
    const callbacks: Array<(value: number) => void> = [];
    const feed = new SnapshotFeed<number, CountState>({
      initial: () => ({ count: 0, label: "" }),
      subscribe: (cb) => {
        callbacks.push(cb);
        return () => undefined;
      },
      reduce: (value) => ({ count: value, label: `#${String(value)}` }),
    });

    const first = feed.retain();
    callbacks[0]!(25);
    first();

    const second = feed.retain();
    callbacks[1]!(30);
    callbacks[0]!(999); // 迟到的旧代次回调
    expect(feed.received.getState().count).toBe(30);

    flushFrame();
    expect(feed.store.getState().count).toBe(30);
    second();
  });
});

it("resetOnRelease：末个 release 把 state 擦回 initial（空态被当语义用的 feed）", () => {
  const src = makeSource();
  const feed = new SnapshotFeed<number, CountState>({
    initial: () => ({ count: 0, label: "" }),
    resetOnRelease: true,
    subscribe: src.subscribe,
    reduce: (value) => ({ count: value, label: `#${String(value)}` }),
  });

  const release = feed.retain();
  src.push(7);
  flushFrame();
  expect(feed.store.getState().count).toBe(7);

  release();
  expect(feed.store.getState()).toEqual({ count: 0, label: "" });
  expect(feed.received.getState()).toEqual({ count: 0, label: "" });
});
