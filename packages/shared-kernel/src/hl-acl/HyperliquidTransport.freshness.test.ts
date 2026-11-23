import { WebSocketRequestError } from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { worstFreshness } from "../feeds/freshness";
import type {
  HyperliquidConnectionStatus,
  HyperliquidConnectionStatusSource,
} from "./HyperliquidConnectionStatus";
import {
  HyperliquidTransport,
  type OpenSubscription,
  type RawSubscription,
  type SubscriptionLossOptions,
} from "./HyperliquidTransport";

/** 可手动切换的连接态。 */
function makeFakeConnection(initial: HyperliquidConnectionStatus = "online") {
  let status = initial;
  const listeners = new Set<() => void>();
  const source: HyperliquidConnectionStatusSource = {
    getSnapshot: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(next: HyperliquidConnectionStatus) {
      status = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** fake socket 上的一条 channel：可推帧、可让 SDK 丢弃已确认订阅。 */
function makeFakeChannel() {
  let emit: ((raw: unknown) => void) | undefined;
  let options: SubscriptionLossOptions | undefined;
  const open: OpenSubscription = (e, o) => {
    emit = e;
    options = o;
    const sub: RawSubscription = { unsubscribe: () => Promise.resolve() };
    return Promise.resolve(sub);
  };
  return {
    open,
    push: (raw: unknown = {}) => emit?.(raw),
    lose: (error: unknown) => options?.onError(error),
  };
}

const SPOT_KEY = "spotState:0xabc";
const ORDERS_KEY = "openOrders:0xabc";

describe("HyperliquidTransport.freshnessOf", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("周期 key 末帧后超 12s 转 stale，新帧回 fresh", async () => {
    const connection = makeFakeConnection();
    const t = new HyperliquidTransport({ connection: connection.source });
    const ch = makeFakeChannel();
    t.shared(SPOT_KEY, ch.open, vi.fn());
    await Promise.resolve();
    const freshness = t.freshnessOf(SPOT_KEY);
    const listener = vi.fn();
    freshness.subscribe(listener);

    ch.push();
    expect(freshness.getSnapshot()).toBe("fresh");

    vi.advanceTimersByTime(11_999);
    expect(freshness.getSnapshot()).toBe("fresh");
    vi.advanceTimersByTime(1);
    expect(freshness.getSnapshot()).toBe("stale");
    expect(listener).toHaveBeenCalledTimes(1);

    ch.push();
    expect(freshness.getSnapshot()).toBe("fresh");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("已订阅但首帧 12s 未到判 stale", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    t.shared(SPOT_KEY, makeFakeChannel().open, vi.fn());
    await Promise.resolve();
    expect(t.freshnessOf(SPOT_KEY).getSnapshot()).toBe("fresh");
    vi.advanceTimersByTime(12_000);
    expect(t.freshnessOf(SPOT_KEY).getSnapshot()).toBe("stale");
  });

  it("另一 key 的帧不改变本 key 的新鲜度", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    const spot = makeFakeChannel();
    const orders = makeFakeChannel();
    t.shared(SPOT_KEY, spot.open, vi.fn());
    t.shared(ORDERS_KEY, orders.open, vi.fn());
    await Promise.resolve();
    spot.push();
    orders.push();

    // 只有 openOrders 在持续推帧：spotState 照样到点转 stale。
    for (let elapsed = 0; elapsed < 12_000; elapsed += 4_000) {
      vi.advanceTimersByTime(4_000);
      orders.push();
    }
    expect(t.freshnessOf(SPOT_KEY).getSnapshot()).toBe("stale");
    expect(t.freshnessOf(ORDERS_KEY).getSnapshot()).toBe("fresh");
  });

  it("连接 reconnecting ⇒ stale，offline ⇒ lost，回 online 且未超时 ⇒ fresh", async () => {
    const connection = makeFakeConnection();
    const t = new HyperliquidTransport({ connection: connection.source });
    const ch = makeFakeChannel();
    t.shared(SPOT_KEY, ch.open, vi.fn());
    await Promise.resolve();
    ch.push();
    const freshness = t.freshnessOf(SPOT_KEY);
    const listener = vi.fn();
    freshness.subscribe(listener);

    connection.set("reconnecting");
    expect(freshness.getSnapshot()).toBe("stale");
    connection.set("offline");
    expect(freshness.getSnapshot()).toBe("lost");
    connection.set("online");
    expect(freshness.getSnapshot()).toBe("fresh");
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("事件 key 订阅确认才 fresh，不按时间判 stale", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    t.shared("trades:BTC", makeFakeChannel().open, vi.fn());
    expect(t.freshnessOf("trades:BTC").getSnapshot()).toBe("stale");
    await Promise.resolve();
    expect(t.freshnessOf("trades:BTC").getSnapshot()).toBe("fresh");
    vi.advanceTimersByTime(60_000);
    expect(t.freshnessOf("trades:BTC").getSnapshot()).toBe("fresh");
  });

  it("已确认订阅被 SDK 丢弃（退避重订）⇒ 当场 stale，不等计时器；重订成功回 fresh", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    const ch = makeFakeChannel();
    t.shared(SPOT_KEY, ch.open, vi.fn(), vi.fn());
    await Promise.resolve();
    ch.push();
    const freshness = t.freshnessOf(SPOT_KEY);

    ch.lose(new WebSocketRequestError("Request timed out after 10000 ms"));
    expect(freshness.getSnapshot()).toBe("stale");

    await vi.advanceTimersByTimeAsync(1_000); // transport 退避 1s 重订
    expect(freshness.getSnapshot()).toBe("fresh");
  });

  it("retry=false 失效 ⇒ 先发布 lost，再通知 errorHandler；重新订阅即清除", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    const ch = makeFakeChannel();
    const freshness = t.freshnessOf(SPOT_KEY);
    const seen: string[] = [];
    freshness.subscribe(() => seen.push(`listener:${freshness.getSnapshot()}`));
    t.shared(SPOT_KEY, ch.open, vi.fn(), () => seen.push(`error:${freshness.getSnapshot()}`));
    await Promise.resolve();
    ch.push();

    // 连接被永久终止：不重试（retry=false）。
    ch.lose(new WebSocketRequestError("WebSocket connection permanently terminated"));
    expect(freshness.getSnapshot()).toBe("lost");
    expect(seen.indexOf("listener:lost")).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf("listener:lost")).toBeLessThan(seen.indexOf("error:lost"));

    const again = makeFakeChannel();
    t.shared(SPOT_KEY, again.open, vi.fn());
    await Promise.resolve();
    again.push();
    expect(freshness.getSnapshot()).toBe("fresh");
  });

  it("瞬时失效时已无消费者：只收摊，不留 lost", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    let reject: ((error: unknown) => void) | undefined;
    const off = t.shared(
      SPOT_KEY,
      () =>
        new Promise<RawSubscription>((_resolve, r) => {
          reject = r;
        }),
      vi.fn(),
    );
    off();
    reject?.(new WebSocketRequestError("WebSocket connection closed"));
    await Promise.resolve();
    await Promise.resolve();
    expect(t.freshnessOf(SPOT_KEY).getSnapshot()).toBe("stale");
  });

  it("首订被非瞬时拒收（retry=false）⇒ lost", async () => {
    const t = new HyperliquidTransport({ connection: makeFakeConnection().source });
    t.shared(
      SPOT_KEY,
      () => Promise.reject(new WebSocketRequestError("Cannot track more than 15 total users.")),
      vi.fn(),
      vi.fn(),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(t.freshnessOf(SPOT_KEY).getSnapshot()).toBe("lost");
  });

  it("没注入连接态时只看 channel 自身", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFakeChannel();
    t.shared(SPOT_KEY, ch.open, vi.fn());
    await Promise.resolve();
    ch.push();
    expect(t.freshnessOf(SPOT_KEY).getSnapshot()).toBe("fresh");
  });
});

describe("worstFreshness", () => {
  it("取最差态：lost > stale > fresh", () => {
    expect(worstFreshness("fresh", "stale")).toBe("stale");
    expect(worstFreshness("stale", "lost", "fresh")).toBe("lost");
    expect(worstFreshness("fresh", "fresh")).toBe("fresh");
    expect(worstFreshness()).toBe("fresh");
  });
});
