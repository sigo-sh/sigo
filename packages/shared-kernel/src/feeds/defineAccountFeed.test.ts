/**
 * defineAccountFeed：账户维 feed 的机制层——WS↔HTTP 互斥（两条源口径不同）、rAF 合帧、
 * retain/release 生命周期、写后回读语义、连续失败才判错、`reduce` 的 source 分流、
 * 无 HTTP 源的纯 WS channel、按 transport 新鲜度接管兜底（ADR-0324）。
 *
 * 领域中立：载荷是个 `{ value }` 假件，不牵任何 context 的读模型。
 * rAF 与定时器都用手动桩驱动，时序完全确定。
 */
import { WebSocketRequestError } from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "../address/Address";
import { HyperliquidTransport, type OpenSubscription } from "../hl-acl/HyperliquidTransport";
import { defineAccountFeed, type FrameSource } from "./defineAccountFeed";
import type { FeedFreshness, FreshnessSource } from "./freshness";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
const OTHER = "0x1111111111111111111111111111111111111111" as Address;

const POLL_MS = 60_000;
/** 远超任何退避上限的等待窗口：用来证明「原语不会再订」。 */
const NEVER_AGAIN_HORIZON_MS = 10 * 60_000;

/** SDK 在首订未 ack 时断线抛的原样错误（`_dispatcher.js` handleDisconnect）。 */
function connectionClosed(): WebSocketRequestError {
  return new WebSocketRequestError("WebSocket connection closed", {
    request: { method: "subscribe" },
  });
}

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

interface Payload {
  readonly value: string | undefined;
  /** 本载荷最后一次是由哪种源写入的——用来钉 `reduce` 收到的 source。 */
  readonly from: FrameSource | undefined;
}

function makeSource() {
  const pushes = new Map<string, (frame: string) => void>();
  const fails = new Map<string, (error: unknown) => void>();
  let subscribes = 0;
  let unsubscribes = 0;
  let loads = 0;
  let nextLoad: () => Promise<string> = () => Promise.resolve("http");
  /** 按地址可手动切换的新鲜度（假 transport.freshnessOf）；默认 fresh。 */
  const freshnessValues = new Map<string, FeedFreshness>();
  const freshnessListeners = new Map<string, Set<() => void>>();

  return {
    subscribe: (address: Address, push: (frame: string) => void, onError: (e: unknown) => void) => {
      subscribes += 1;
      pushes.set(address, push);
      fails.set(address, onError);
      return () => {
        unsubscribes += 1;
        pushes.delete(address);
        fails.delete(address);
      };
    },
    load: () => {
      loads += 1;
      return nextLoad();
    },
    freshness: (address: Address): FreshnessSource => ({
      getSnapshot: () => freshnessValues.get(address) ?? "fresh",
      subscribe: (listener) => {
        const set = freshnessListeners.get(address) ?? new Set();
        freshnessListeners.set(address, set);
        set.add(listener);
        return () => set.delete(listener);
      },
    }),
    setFreshness: (value: FeedFreshness, address: Address = USER) => {
      freshnessValues.set(address, value);
      for (const listener of [...(freshnessListeners.get(address) ?? [])]) listener();
    },
    push: (frame: string, address: Address = USER) => pushes.get(address)?.(frame),
    fail: (error: unknown, address: Address = USER) => fails.get(address)?.(error),
    setLoad: (next: () => Promise<string>) => {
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

type Source = ReturnType<typeof makeSource>;

function makeFeed(src: Source, options: { readonly withFallback?: boolean } = {}) {
  const onStreamError = vi.fn();
  const feed = defineAccountFeed<string, Payload>({
    initial: () => ({ value: undefined, from: undefined }),
    subscribe: src.subscribe,
    freshness: src.freshness,
    reduce: (_prev, frame, source) => ({ value: frame, from: source }),
    ...(options.withFallback === false ? {} : { fallback: { load: src.load, pollMs: POLL_MS } }),
    onStreamError,
  });
  return { feed, onStreamError };
}

describe("defineAccountFeed", () => {
  it("rAF 合帧：一帧内多条推送只通知一次，取最新值", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();

    let notifications = 0;
    feed.storeFor(USER).subscribe(() => {
      notifications += 1;
    });

    src.push("a");
    src.push("b");
    src.push("c");
    flushFrame();

    expect(notifications).toBe(1);
    expect(feed.storeFor(USER).getState().value).toBe("c");
    expect(feed.storeFor(USER).getState().freshness).toBe("fresh");
    expect(feed.storeFor(USER).getState().isLoading).toBe(false);

    release();
  });

  it("🔴 WS 接管后丢弃在途 HTTP 结果：两条源口径不同，落地即把权威值盖成旧数", async () => {
    const src = makeSource();
    let resolveLoad: ((frame: string) => void) | undefined;
    src.setLoad(
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const { feed } = makeFeed(src);
    const release = feed.retain(USER);

    src.push("ws-authoritative");
    flushFrame();
    resolveLoad?.("http-stale");
    await settle();
    flushFrame();

    expect(feed.storeFor(USER).getState().value).toBe("ws-authoritative");

    release();
  });

  it("reduce 按源分流：WS 帧给 stream，HTTP 兜底给 snapshot", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);

    // 冷启动首拉走 HTTP。
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().from).toBe("snapshot");

    src.push("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().from).toBe("stream");

    release();
  });

  it("freshness 掉出 fresh 即退回 HTTP 兜底，并按 pollMs 续摊", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    expect(src.loads).toBe(1); // 冷启动立刻拉一份，不空等 WS 首帧

    src.push("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().freshness).toBe("fresh");

    src.setFreshness("stale");
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().freshness).toBe("stale");
    expect(feed.storeFor(USER).getState().value).toBe("http");
    expect(src.loads).toBe(2);

    vi.advanceTimersByTime(POLL_MS);
    await settle();
    expect(src.loads).toBe(3);

    // stale → lost 不重复首拉：兜底已在跑，节奏不变。
    src.setFreshness("lost");
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().freshness).toBe("lost");
    expect(src.loads).toBe(3);

    release();
  });

  it("🔴 回 fresh 后丢弃在途 HTTP，轮询随之停摆", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    src.push("ws-1");
    flushFrame();

    let resolveLoad: ((frame: string) => void) | undefined;
    src.setLoad(
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    src.setFreshness("stale");
    const loadsAtFallback = src.loads;

    // WS 恢复：transport 先判 fresh 再投递帧。
    src.setFreshness("fresh");
    src.push("ws-2");
    resolveLoad?.("http-stale");
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState()).toMatchObject({ value: "ws-2", freshness: "fresh" });

    vi.advanceTimersByTime(POLL_MS * 3);
    await settle();
    expect(src.loads).toBe(loadsAtFallback);

    release();
  });

  it("中断后重订 ack 回 fresh、新帧未到：在途 HTTP 照常落地（旧帧不算数）", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    src.push("ws-before");
    flushFrame();

    let resolveLoad: ((frame: string) => void) | undefined;
    src.setLoad(
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    src.setFreshness("stale");
    src.setFreshness("fresh"); // 重订 ack，但重连后的首帧还没到
    resolveLoad?.("http-after-reconnect");
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().value).toBe("http-after-reconnect");

    release();
  });

  it("冷启动 fresh 但首帧未到：HTTP 首拉照常落地（不当成 WS 已接管）", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState()).toMatchObject({
      value: "http",
      freshness: "fresh",
      isLoading: false,
    });
    release();
  });

  it("订阅被上游拒收：诊断钩子拿到 error，兜底由原语切换", async () => {
    const src = makeSource();
    const { feed, onStreamError } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();

    src.push("ws");
    flushFrame();
    const loadsBefore = src.loads;

    // transport 对非瞬时失效先置 lost 再回调 onError（ADR-0324 决定 2）。
    const boom = new Error("Error parsing JSON into valid websocket request");
    src.setFreshness("lost");
    src.fail(boom);
    await settle();
    flushFrame();

    expect(onStreamError).toHaveBeenCalledWith(boom);
    expect(src.loads).toBe(loadsBefore + 1);
    expect(feed.storeFor(USER).getState().freshness).toBe("lost");
    expect(feed.storeFor(USER).getState().value).toBe("http");

    // 🔴 显式拒收不重订：对死订阅刷请求只会换来同一个错（SIGLA-702）。
    vi.advanceTimersByTime(NEVER_AGAIN_HORIZON_MS);
    await settle();
    expect(src.subscribes).toBe(1);

    release();
  });

  it("🔴 断线拒收：原语只切 HTTP 兜底，不自行重订（重订归 transport，SIGLA-1115）", async () => {
    const src = makeSource();
    const { feed, onStreamError } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();

    src.push("ws");
    flushFrame();

    // 断线：连接态转 reconnecting ⇒ transport 判 stale。
    const closed = connectionClosed();
    src.setFreshness("stale");
    src.fail(closed);
    await settle();
    flushFrame();

    expect(onStreamError).toHaveBeenCalledWith(closed);
    expect(feed.storeFor(USER).getState().freshness).toBe("stale");
    expect(feed.storeFor(USER).getState().value).toBe("http");

    vi.advanceTimersByTime(NEVER_AGAIN_HORIZON_MS);
    await settle();
    expect(src.subscribes).toBe(1);
    expect(src.unsubscribes).toBe(0);

    release();
  });

  it("🔴 首订未 ack 时断线：HTTP 兜底 → transport 重订后首帧停轮询，全程只有一份底层订阅", async () => {
    // 真 transport 在下：钉住「原语不重订 + transport 重订」叠起来不会变成两份订阅。
    const transport = new HyperliquidTransport();
    let emit: ((raw: unknown) => void) | undefined;
    let opens = 0;
    let live = 0;
    const open: OpenSubscription = (e) => {
      opens += 1;
      if (opens === 1) return Promise.reject(connectionClosed());
      emit = e;
      live += 1;
      return Promise.resolve({
        unsubscribe: () => {
          live -= 1;
          return Promise.resolve();
        },
      });
    };
    let loads = 0;
    const onStreamError = vi.fn();
    const feed = defineAccountFeed<string, Payload>({
      initial: () => ({ value: undefined, from: undefined }),
      subscribe: (address, push, onError) =>
        transport.shared(`spotState:${address}`, open, (raw) => push(raw as string), onError),
      freshness: (address) => transport.freshnessOf(`spotState:${address}`),
      reduce: (_prev, frame, source) => ({ value: frame, from: source }),
      fallback: {
        load: () => {
          loads += 1;
          return Promise.resolve("http");
        },
        pollMs: POLL_MS,
      },
      onStreamError,
    });

    const release = feed.retain(USER);
    await settle();
    flushFrame();
    expect(onStreamError).toHaveBeenCalledWith(expect.any(WebSocketRequestError));
    expect(feed.storeFor(USER).getState().value).toBe("http");
    expect(opens).toBe(1);

    vi.advanceTimersByTime(1_000);
    await settle();
    expect(opens).toBe(2);
    expect(live).toBe(1);

    emit?.("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().freshness).toBe("fresh");
    expect(feed.storeFor(USER).getState().value).toBe("ws");

    // 轮询已停：stale 窗口（12s）内持续推帧，不再打 HTTP；也没有第二份订阅冒出来。
    const before = loads;
    vi.advanceTimersByTime(11_999);
    emit?.("ws2");
    vi.advanceTimersByTime(11_999);
    await settle();
    expect(loads).toBe(before);
    expect(opens).toBe(2);
    expect(live).toBe(1);

    release();
    await settle();
    expect(live).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("连续失败到第 3 次才判错；成功一帧即清除", async () => {
    const src = makeSource();
    src.setLoad(() => Promise.reject(new Error("429")));
    const { feed } = makeFeed(src);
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

    src.push("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().isError).toBe(false);

    release();
  });

  it("判错只动状态位，不擦已有载荷", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState().value).toBe("http");

    // WS 断流后连续三次 HTTP 失败：isError 立起来，但上一份载荷必须还在。
    src.setLoad(() => Promise.reject(new Error("429")));
    src.setFreshness("lost");
    src.fail(new Error("dead"));
    await settle();
    vi.advanceTimersByTime(1_000);
    await settle();
    vi.advanceTimersByTime(2_000);
    await settle();
    flushFrame();

    expect(feed.storeFor(USER).getState().isError).toBe(true);
    expect(feed.storeFor(USER).getState().value).toBe("http");

    release();
  });

  it("refresh：WS 在推帧时不打 HTTP；WS 已死时立刻回读并把失败交给调用方", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    const afterOpen = src.loads;

    src.push("ws");
    flushFrame();
    await feed.refresh(USER);
    expect(src.loads).toBe(afterOpen); // WS 权威，写后回读不打 HTTP

    src.setFreshness("lost");
    src.fail(new Error("dead"));
    await settle();
    const afterFallback = src.loads;

    src.setLoad(() => Promise.reject(new Error("boom")));
    await expect(feed.refresh(USER)).rejects.toThrow("boom");
    expect(src.loads).toBe(afterFallback + 1);

    release();
  });

  it("refresh：没人在订的地址原地跳过（下一个 retain 本来就会首拉）", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);

    await feed.refresh(USER);
    expect(src.loads).toBe(0);
  });

  it("refreshAll：只回读在订且已断流的地址", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const releaseUser = feed.retain(USER);
    const releaseOther = feed.retain(OTHER);
    await settle();
    const afterOpen = src.loads; // 两个地址各首拉一份
    expect(afterOpen).toBe(2);

    // USER 有 WS 在推帧 ⇒ 跳过；OTHER 没有 ⇒ 回读。
    src.push("ws", USER);
    flushFrame();
    await feed.refreshAll();
    expect(src.loads).toBe(afterOpen + 1);

    releaseUser();
    releaseOther();
  });

  it("retain 多份共享一份订阅；全部 release 后即刻退订，但保留最后一份载荷（ADR-0149）", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const r1 = feed.retain(USER);
    const r2 = feed.retain(USER);
    expect(src.subscribes).toBe(1);

    src.push("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().value).toBe("ws");

    r1();
    expect(src.unsubscribes).toBe(0);
    r2();
    expect(src.unsubscribes).toBe(1);
    // 订阅已断 ⇒ 不再冒称推送活着；载荷与「已加载」原样留着，切回先有数。
    const kept = {
      value: "ws",
      from: "stream",
      isLoading: false,
      isError: false,
      freshness: "stale",
    };
    expect(feed.storeFor(USER).getState()).toEqual(kept);
    expect(feed.receivedFor(USER).getState()).toEqual(kept);
    // 换账户读的是另一个地址的 entry，天然拿不到这份。
    expect(feed.storeFor(OTHER).getState().value).toBeUndefined();
  });

  it("re-retain：先显示上一份（不回到 loading），首拉 / 首帧到达后静默替换", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    src.push("old");
    flushFrame();
    release();

    src.setLoad(() => new Promise<string>(() => undefined));
    feed.retain(USER);
    expect(src.subscribes).toBe(2);
    expect(src.loads).toBe(2);
    expect(feed.storeFor(USER).getState()).toMatchObject({ value: "old", isLoading: false });

    src.push("new");
    flushFrame();
    expect(feed.storeFor(USER).getState()).toMatchObject({
      value: "new",
      isLoading: false,
      freshness: "fresh",
    });
  });

  it("从没拿到过数据就 release：仍是 loading 态，不把「未知」伪装成「已加载」", () => {
    const src = makeSource();
    src.setLoad(() => new Promise<string>(() => undefined));
    const { feed } = makeFeed(src);
    feed.retain(USER)();
    expect(feed.storeFor(USER).getState()).toMatchObject({ value: undefined, isLoading: true });
  });

  it("display:false 的业务持有者读 received，不驱动展示合帧", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const releaseBusiness = feed.retain(USER, { display: false });
    await settle();

    src.push("ws");
    expect(frameCb).toBeNull();
    expect(feed.receivedFor(USER).getState().value).toBe("ws");
    // 无展示消费者时视图读接收层：新挂载的展示方首帧就有值。
    expect(feed.storeFor(USER).getState().value).toBe("ws");

    // 展示需求 0→1 当场对齐，不等下一帧。
    const releaseDisplay = feed.retain(USER);
    expect(src.subscribes).toBe(1);
    expect(feed.storeFor(USER).getState().value).toBe("ws");

    releaseDisplay();
    releaseBusiness();
  });

  it("无 fallback 的纯 WS channel：不首拉、不轮询，掉出 fresh 只转述状态", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src, { withFallback: false });
    const release = feed.retain(USER);
    await settle();

    expect(src.loads).toBe(0); // 没 HTTP 源，冷启动无处可拉

    src.push("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().value).toBe("ws");
    expect(feed.storeFor(USER).getState().freshness).toBe("fresh");

    // 无处可退：lost 只写进状态（壳渲染），不轮询。
    src.setFreshness("lost");
    await settle();
    flushFrame();
    expect(feed.storeFor(USER).getState()).toMatchObject({ value: "ws", freshness: "lost" });
    expect(src.loads).toBe(0);

    // refresh 同样是 no-op，不抛。
    await feed.refresh(USER);
    expect(src.loads).toBe(0);

    release();
  });

  it("🔴 有兜底时流非 fresh 到达的快照帧让位 HTTP：不落地、不停轮询（复合 feed 的另一路续不了命）", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src);
    const release = feed.retain(USER);
    await settle();
    src.push("ws");
    flushFrame();

    // 复合 feed 的一路断流：整体 stale，HTTP 接管。
    src.setFreshness("stale");
    await settle();
    flushFrame();
    expect(src.loads).toBe(2);
    expect(feed.storeFor(USER).getState().value).toBe("http");

    // 另一路照推，帧里夹着断掉那路的旧值：不能盖 HTTP，更不能把轮询掐掉。
    src.push("ws-old");
    flushFrame();
    expect(feed.storeFor(USER).getState().value).toBe("http");
    vi.advanceTimersByTime(POLL_MS);
    await settle();
    expect(src.loads).toBe(3);

    // 回 fresh 后的新帧照常接管。
    src.setFreshness("fresh");
    src.push("ws-new");
    flushFrame();
    expect(feed.storeFor(USER).getState()).toMatchObject({ value: "ws-new", freshness: "fresh" });
    vi.advanceTimersByTime(NEVER_AGAIN_HORIZON_MS);
    await settle();
    expect(src.loads).toBe(3);

    release();
  });

  it("无兜底时流非 fresh 的帧照常落地：WS 是唯一源，丢了就只剩冻结", async () => {
    const src = makeSource();
    const { feed } = makeFeed(src, { withFallback: false });
    const release = feed.retain(USER);
    src.setFreshness("stale");
    src.push("ws");
    flushFrame();
    expect(feed.storeFor(USER).getState().value).toBe("ws");
    release();
  });
});

describe("defineAccountFeed append 模式", () => {
  interface Batch {
    readonly items: ReadonlyArray<string>;
    readonly isSnapshot: boolean;
    readonly source: FrameSource;
  }

  function makeAppendSource() {
    let push: ((items: ReadonlyArray<string>, isSnapshot: boolean) => void) | undefined;
    let nextLoad: () => Promise<ReadonlyArray<string>> = () => Promise.resolve(["h1"]);
    let freshness: FeedFreshness = "fresh";
    const listeners = new Set<() => void>();
    let loads = 0;
    return {
      subscribe: (
        _address: Address,
        cb: (items: ReadonlyArray<string>, isSnapshot: boolean) => void,
      ) => {
        push = cb;
        return () => {
          push = undefined;
        };
      },
      freshness: (): FreshnessSource => ({
        getSnapshot: () => freshness,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      }),
      load: () => {
        loads += 1;
        return nextLoad();
      },
      push: (items: ReadonlyArray<string>, isSnapshot = false) => push?.(items, isSnapshot),
      setFreshness: (value: FeedFreshness) => {
        freshness = value;
        for (const listener of [...listeners]) listener();
      },
      setLoad: (next: () => Promise<ReadonlyArray<string>>) => {
        nextLoad = next;
      },
      get loads() {
        return loads;
      },
    };
  }

  function makeAppendFeed(src: ReturnType<typeof makeAppendSource>) {
    const batches: Batch[] = [];
    const feed = defineAccountFeed<string, { readonly items: ReadonlyArray<string> }>({
      mode: "append",
      initial: () => ({ items: [] }),
      subscribe: src.subscribe,
      freshness: src.freshness,
      // 快照替换、增量前插：只为钉住原语交给 reduce 的批次，不含领域去重。
      reduce: (prev, batch) => {
        batches.push(batch);
        return { items: batch.isSnapshot ? batch.items : [...batch.items, ...prev.items] };
      },
      fallback: { load: src.load, pollMs: POLL_MS },
    });
    return { feed, batches };
  }

  it("HTTP 快照、WS 快照、WS 增量各自带对 isSnapshot / source 交给 reduce", async () => {
    const src = makeAppendSource();
    const { feed, batches } = makeAppendFeed(src);
    const release = feed.retain(USER);
    await settle();
    src.push(["s1", "s2"], true);
    src.push(["i1"]);

    expect(batches).toEqual([
      { items: ["h1"], isSnapshot: true, source: "snapshot" },
      { items: ["s1", "s2"], isSnapshot: true, source: "stream" },
      { items: ["i1"], isSnapshot: false, source: "stream" },
    ]);
    release();
  });

  it("🔴 一帧内多批增量全部并入，展示层只通知一次、不丢条", async () => {
    const src = makeAppendSource();
    const { feed } = makeAppendFeed(src);
    const release = feed.retain(USER);
    await settle();
    flushFrame();
    const view = feed.storeFor(USER);
    const listener = vi.fn();
    const off = view.subscribe(listener);

    src.push(["a"]);
    src.push(["b"]);
    src.push(["c"]);
    // 接收层逐批即时并入（业务持有者零延迟）。
    expect(feed.receivedFor(USER).getState().items).toEqual(["c", "b", "a", "h1"]);
    flushFrame();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(view.getState().items).toEqual(["c", "b", "a", "h1"]);

    off();
    release();
  });

  it("🔴 流非 fresh 时增量照样并入（不丢条），但不构成接管信号：轮询继续", async () => {
    const src = makeAppendSource();
    const { feed } = makeAppendFeed(src);
    const release = feed.retain(USER);
    await settle();
    src.push(["s1"], true);
    src.setFreshness("stale");
    await settle();
    expect(src.loads).toBe(2);

    src.push(["i1"]);
    expect(feed.receivedFor(USER).getState().items[0]).toBe("i1");
    vi.advanceTimersByTime(POLL_MS);
    await settle();
    expect(src.loads).toBe(3);
    release();
  });
});
