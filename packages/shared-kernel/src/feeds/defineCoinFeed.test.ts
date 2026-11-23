/**
 * defineCoinFeed：latest / append 两种合帧策略正确 reduce 进 store，
 * 且 teardown 内化——release 时退订底层 + 取消挂起帧 + 重置 initial。
 * rAF 用手动桩驱动，flush 时机确定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defineCoinFeed } from "./defineCoinFeed";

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

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

/** 假 per-coin WS 源：记录订阅/退订，暴露 push 入口。 */
function makeSource<M>() {
  let push: ((m: M) => void) | undefined;
  let subscribes = 0;
  let unsubscribes = 0;
  return {
    subscribe: (_coin: string, cb: (m: M) => void) => {
      subscribes += 1;
      push = cb;
      return () => {
        unsubscribes += 1;
        push = undefined;
      };
    },
    push: (m: M) => push?.(m),
    get subscribes() {
      return subscribes;
    },
    get unsubscribes() {
      return unsubscribes;
    },
  };
}

describe("defineCoinFeed — latest", () => {
  interface CtxState {
    readonly px: string | undefined;
  }

  it("一帧多推取最新，reduce 进 store", () => {
    const src = makeSource<string>();
    const feed = defineCoinFeed<string, CtxState>({
      mode: "latest",
      initial: () => ({ px: undefined }),
      subscribe: src.subscribe,
      reduce: (px) => ({ px }),
    });
    const release = feed.retain("ETH");

    src.push("1");
    src.push("2");
    expect(feed.storeFor("ETH").getState().px).toBeUndefined(); // 帧未到

    flushFrame();
    expect(feed.storeFor("ETH").getState().px).toBe("2"); // latest-wins
    release();
  });

  it("release：退订底层 + 取消挂起帧 + 重置 initial", () => {
    const src = makeSource<string>();
    const feed = defineCoinFeed<string, CtxState>({
      mode: "latest",
      initial: () => ({ px: undefined }),
      subscribe: src.subscribe,
      reduce: (px) => ({ px }),
    });
    const release = feed.retain("ETH");
    src.push("7");
    flushFrame();
    expect(feed.storeFor("ETH").getState().px).toBe("7");

    src.push("8"); // 挂起未 flush
    release();

    expect(src.unsubscribes).toBe(1);
    expect(frameCb).toBeNull(); // 帧已取消
    expect(feed.storeFor("ETH").getState().px).toBeUndefined(); // 重置
  });

  it("仅业务需求时持续接收但不安排展示帧，展示恢复读取完整最新快照", () => {
    const src = makeSource<string>();
    const feed = defineCoinFeed<string, CtxState>({
      mode: "latest",
      initial: () => ({ px: undefined }),
      subscribe: src.subscribe,
      reduce: (px) => ({ px }),
    });
    const releaseBusiness = feed.retain("ETH", { display: false });

    src.push("7");
    expect(frameCb).toBeNull();
    expect(feed.receivedFor("ETH").getState().px).toBe("7");
    // 无展示消费者时视图读接收层：新挂载的展示方首帧就拿到业务持有者早已收到的值。
    expect(feed.storeFor("ETH").getState().px).toBe("7");

    // 展示需求 0→1 当场对齐，不等下一帧：视图换源前后是同一份快照，不闪空、不闪旧值。
    const releaseDisplay = feed.retain("ETH");
    expect(src.subscribes).toBe(1);
    expect(feed.storeFor("ETH").getState().px).toBe("7");

    releaseDisplay();
    expect(src.unsubscribes).toBe(0);
    src.push("8");
    expect(frameCb).toBeNull();
    releaseBusiness();
    expect(src.unsubscribes).toBe(1);
  });

  it("reduce 拿到接收层上一份 state——可跨帧复用引用", () => {
    const src = makeSource<string>();
    const seen: Array<CtxState> = [];
    const feed = defineCoinFeed<string, CtxState>({
      mode: "latest",
      initial: () => ({ px: undefined }),
      subscribe: src.subscribe,
      reduce: (px, prev) => {
        seen.push(prev);
        return prev.px === px ? prev : { px };
      },
    });
    const release = feed.retain("ETH");
    src.push("7");
    const first = feed.receivedFor("ETH").getState();
    src.push("7");

    expect(seen[1]).toBe(first);
    expect(feed.receivedFor("ETH").getState()).toBe(first);
    release();
  });

  it("stateAfterClose：teardown 后按声明保留载荷，而非重置 initial", () => {
    const src = makeSource<string>();
    const feed = defineCoinFeed<string, CtxState>({
      mode: "latest",
      initial: () => ({ px: undefined }),
      subscribe: src.subscribe,
      reduce: (px) => ({ px }),
      stateAfterClose: (last) => last,
    });
    const release = feed.retain("ETH");
    src.push("7");
    flushFrame();
    release();

    expect(src.unsubscribes).toBe(1);
    expect(feed.storeFor("ETH").getState().px).toBe("7");
  });
});

describe("defineCoinFeed — append", () => {
  interface TradesState {
    readonly trades: ReadonlyArray<string>;
  }

  it("一帧 buffer 累积，reduce(prev, 批) 并入（保序不丢条）", () => {
    const src = makeSource<ReadonlyArray<string>>();
    const feed = defineCoinFeed<string, TradesState>({
      mode: "append",
      initial: () => ({ trades: [] }),
      subscribe: src.subscribe,
      reduce: (prev, batch) => ({ trades: [...batch].reverse().concat(prev.trades) }),
    });
    const release = feed.retain("ETH");

    src.push(["a", "b"]);
    src.push(["c"]);
    expect(feed.storeFor("ETH").getState().trades).toEqual([]); // 帧未到

    flushFrame();
    // buffer = [a,b,c]，reduce reverse → [c,b,a]
    expect(feed.storeFor("ETH").getState().trades).toEqual(["c", "b", "a"]);
    release();
  });

  it("仅业务需求时完整归约追加事件，恢复展示不丢领域变化", () => {
    const src = makeSource<ReadonlyArray<string>>();
    const feed = defineCoinFeed<string, TradesState>({
      mode: "append",
      initial: () => ({ trades: [] }),
      subscribe: src.subscribe,
      reduce: (prev, batch) => ({ trades: [...batch].reverse().concat(prev.trades) }),
    });
    const releaseBusiness = feed.retain("ETH", { display: false });

    src.push(["a"]);
    src.push(["b"]);
    flushFrame();
    expect(feed.receivedFor("ETH").getState().trades).toEqual(["b", "a"]);
    // 无展示消费者时视图读接收层。
    expect(feed.storeFor("ETH").getState().trades).toEqual(["b", "a"]);

    const releaseDisplay = feed.retain("ETH");
    expect(feed.storeFor("ETH").getState().trades).toEqual(["b", "a"]);
    releaseDisplay();
    releaseBusiness();
  });
});

describe("defineCoinFeed freshness", () => {
  it("freshnessFor(coin) 转述按 coin 注入的源；未注入恒 fresh", () => {
    const sources = { BTC: "stale", ETH: "lost" } as const;
    const feed = defineCoinFeed<number, { readonly n: number }>({
      mode: "latest",
      initial: () => ({ n: 0 }),
      subscribe: () => () => undefined,
      reduce: (n) => ({ n }),
      freshness: (coin) => ({
        getSnapshot: () => sources[coin as keyof typeof sources],
        subscribe: () => () => undefined,
      }),
    });
    expect(feed.freshnessFor("BTC").getSnapshot()).toBe("stale");
    expect(feed.freshnessFor("ETH").getSnapshot()).toBe("lost");

    const bare = defineCoinFeed<number, { readonly n: number }>({
      mode: "latest",
      initial: () => ({ n: 0 }),
      subscribe: () => () => undefined,
      reduce: (n) => ({ n }),
    });
    expect(bare.freshnessFor("BTC").getSnapshot()).toBe("fresh");
  });
});
