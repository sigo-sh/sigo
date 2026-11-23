import { WebSocketRequestError } from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HyperliquidTransport,
  type OpenSubscription,
  type RawSubscription,
} from "./HyperliquidTransport";

/** 造一个 fake open：记录 open 次数，回传可手动 emit 的句柄。 */
function makeFakeChannel() {
  let emit: ((raw: unknown) => void) | undefined;
  const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
  let openCount = 0;
  const open: OpenSubscription = (e) => {
    openCount += 1;
    emit = e;
    const sub: RawSubscription = { unsubscribe };
    return Promise.resolve(sub);
  };
  return {
    open,
    unsubscribe,
    push: (raw: unknown) => emit?.(raw),
    get openCount() {
      return openCount;
    },
  };
}

describe("HyperliquidTransport refcount / fan-out", () => {
  it("sharedLease末消费者可等待真实unsubscribe ack，pending open也不会提早完成", async () => {
    let finishOpen: ((value: RawSubscription) => void) | undefined;
    let finishClose: (() => void) | undefined;
    const transport = new HyperliquidTransport();
    const lease = transport.sharedLease(
      "l2:ETH:full",
      () =>
        new Promise<RawSubscription>((resolve) => {
          finishOpen = resolve;
        }),
      vi.fn(),
    );
    let completed = false;
    const released = lease.release().then(() => {
      completed = true;
    });
    await Promise.resolve();
    expect(completed).toBe(false);
    finishOpen?.({
      unsubscribe: () =>
        new Promise<void>((resolve) => {
          finishClose = resolve;
        }),
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(completed).toBe(false);
    finishClose?.();
    await released;
    expect(completed).toBe(true);
    expect(lease.release()).toBe(lease.release());
  });

  it("同 key 多订阅者只打开一份底层订阅，fan-out 给所有 handler", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFakeChannel();
    const a = vi.fn();
    const b = vi.fn();

    t.shared("allMids", ch.open, a);
    t.shared("allMids", ch.open, b);
    await Promise.resolve(); // 等 open 的 microtask

    expect(ch.openCount).toBe(1);
    expect(t.activeChannelCount()).toBe(1);

    ch.push({ mids: { ETH: "3000" } });
    expect(a).toHaveBeenCalledWith({ mids: { ETH: "3000" } });
    expect(b).toHaveBeenCalledWith({ mids: { ETH: "3000" } });
  });

  it("末个订阅者退订才关闭底层订阅", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFakeChannel();
    const off1 = t.shared("allMids", ch.open, vi.fn());
    const off2 = t.shared("allMids", ch.open, vi.fn());
    await Promise.resolve();

    off1();
    expect(ch.unsubscribe).not.toHaveBeenCalled();
    expect(t.activeChannelCount()).toBe(1);

    off2();
    expect(ch.unsubscribe).toHaveBeenCalledTimes(1);
    expect(t.activeChannelCount()).toBe(0);
  });

  it("unsubscribe 幂等（多次调用安全）", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFakeChannel();
    const off = t.shared("allMids", ch.open, vi.fn());
    await Promise.resolve();
    off();
    off();
    expect(ch.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("打开期间全退订 → 订阅 resolve 后立即关闭，不泄漏", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFakeChannel();
    const off = t.shared("allMids", ch.open, vi.fn());
    off(); // open promise 尚未 resolve 就退订
    await Promise.resolve();
    await Promise.resolve();
    expect(ch.unsubscribe).toHaveBeenCalledTimes(1);
    expect(t.activeChannelCount()).toBe(0);
  });

  it("pending open 期间同 key 新 consumer 到达时复用原 open，不产生迟到 unsubscribe", async () => {
    let resolveOpen: ((sub: RawSubscription) => void) | undefined;
    const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
    const open = vi.fn(
      () =>
        new Promise<RawSubscription>((resolve) => {
          resolveOpen = resolve;
        }),
    );
    const t = new HyperliquidTransport();
    const firstOff = t.shared("l2Book:ETH:full", open, vi.fn());
    firstOff();
    const second = vi.fn();
    t.shared("l2Book:ETH:full", open, second);

    resolveOpen?.({ unsubscribe });
    await Promise.resolve();

    expect(open).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(t.activeChannelCount()).toBe(1);
  });

  it("closing 期间同 key 新 consumer 等旧 unsubscribe 完成后再打开", async () => {
    let finishClose: (() => void) | undefined;
    const firstUnsubscribe = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishClose = resolve;
        }),
    );
    const secondUnsubscribe = vi.fn((): Promise<void> => Promise.resolve());
    const open = vi
      .fn<OpenSubscription>()
      .mockResolvedValueOnce({ unsubscribe: firstUnsubscribe })
      .mockResolvedValueOnce({ unsubscribe: secondUnsubscribe });
    const t = new HyperliquidTransport();
    const firstOff = t.shared("candle:ETH:1m", open, vi.fn());
    await Promise.resolve();
    firstOff();
    t.shared("candle:ETH:1m", open, vi.fn());

    expect(open).toHaveBeenCalledTimes(1);
    finishClose?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(open).toHaveBeenCalledTimes(2);
    expect(t.activeChannelCount()).toBe(1);
  });

  it("不同 key 各自独立打开", async () => {
    const t = new HyperliquidTransport();
    const ch1 = makeFakeChannel();
    const ch2 = makeFakeChannel();
    t.shared("allMids", ch1.open, vi.fn());
    t.shared("l2Book:ETH", ch2.open, vi.fn());
    await Promise.resolve();
    expect(t.activeChannelCount()).toBe(2);
    expect(ch1.openCount).toBe(1);
    expect(ch2.openCount).toBe(1);
  });

  it("打开失败会通知同 channel consumer，并允许同 key retry", async () => {
    const t = new HyperliquidTransport();
    const firstError = new Error("open failed");
    const onError = vi.fn();
    t.shared("l2Book:ETH:full", () => Promise.reject(firstError), vi.fn(), onError);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(firstError);
    expect(t.activeChannelCount()).toBe(0);

    const retried = makeFakeChannel();
    t.shared("l2Book:ETH:full", retried.open, vi.fn(), onError);
    await Promise.resolve();
    expect(retried.openCount).toBe(1);
    expect(t.activeChannelCount()).toBe(1);
  });
});

/**
 * 可断线/重连的 fake channel —— 模拟 SDK `WebSocketTransport` 的重连契约：
 * 断线期间消息丢弃；重连后 SDK 内部 resubscribe，**继续投递到同一 emit 回调**
 * （即原 RawSubscription 跨重连保持有效，不需要 transport 重新 open）。
 */
function makeReconnectableChannel() {
  let emit: ((raw: unknown) => void) | undefined;
  let connected = true;
  let openCount = 0;
  const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
  const open: OpenSubscription = (e) => {
    openCount += 1;
    emit = e;
    return Promise.resolve({ unsubscribe });
  };
  return {
    open,
    unsubscribe,
    /** 服务端推送：断线期间丢弃（贴近真实 WS）。 */
    push: (raw: unknown) => {
      if (connected) emit?.(raw);
    },
    breakConnection: () => {
      connected = false;
    },
    /** SDK 自动重连 + 内部 resubscribe：恢复向同一 emit 投递。 */
    reconnect: () => {
      connected = true;
    },
    get openCount() {
      return openCount;
    },
  };
}

describe("HyperliquidTransport — 断线重连语义（SDK resubscribe 契约）", () => {
  it("重连后既有 handler 继续收流；transport 不重新 open；refcount 不漂移", async () => {
    const t = new HyperliquidTransport();
    const ch = makeReconnectableChannel();
    const a = vi.fn();
    const b = vi.fn();
    t.shared("allMids", ch.open, a);
    t.shared("allMids", ch.open, b);
    await Promise.resolve();

    ch.push({ seq: 1 });
    ch.breakConnection();
    ch.push({ seq: 2 }); // 断线期间丢弃
    ch.reconnect();
    ch.push({ seq: 3 });

    expect(a.mock.calls.map(([m]) => m)).toEqual([{ seq: 1 }, { seq: 3 }]);
    expect(b.mock.calls.map(([m]) => m)).toEqual([{ seq: 1 }, { seq: 3 }]);
    expect(ch.openCount).toBe(1); // 重订阅是 SDK 内部事务，transport 不重复 open
    expect(t.activeChannelCount()).toBe(1);
  });

  it("断线窗口内新增订阅者：不触发第二次 open，重连后同样收流", async () => {
    const t = new HyperliquidTransport();
    const ch = makeReconnectableChannel();
    const early = vi.fn();
    t.shared("allMids", ch.open, early);
    await Promise.resolve();

    ch.breakConnection();
    const late = vi.fn();
    t.shared("allMids", ch.open, late); // 断线期间加入
    ch.reconnect();
    ch.push({ seq: 9 });

    expect(ch.openCount).toBe(1);
    expect(early).toHaveBeenCalledWith({ seq: 9 });
    expect(late).toHaveBeenCalledWith({ seq: 9 });
  });

  it("重连后末个退订仍正确关闭底层订阅", async () => {
    const t = new HyperliquidTransport();
    const ch = makeReconnectableChannel();
    const off = t.shared("allMids", ch.open, vi.fn());
    await Promise.resolve();

    ch.breakConnection();
    ch.reconnect();
    off();

    expect(ch.unsubscribe).toHaveBeenCalledTimes(1);
    expect(t.activeChannelCount()).toBe(0);
  });
});

/** SDK 在首订未 ack 时断线抛的原样错误（`_dispatcher.js` handleDisconnect）。 */
function connectionClosed(): WebSocketRequestError {
  return new WebSocketRequestError("WebSocket connection closed", {
    request: { method: "subscribe" },
  });
}

/** 让 open 的 reject/resolve 与其 then 回调落地。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/** 远超任何退避上限的等待窗口：用来证明「不会再 open」。 */
const REOPEN_HORIZON_MS = 10 * 60_000;

/**
 * 按脚本逐次失败 / 成功的 fake open：失败队列（构造参数 + `failNext`）非空时本次 open 以队首错误 reject，
 * 空了就 resolve 并接上 emit。
 */
function makeFlakyChannel(...failures: unknown[]) {
  const queue = [...failures];
  let emit: ((raw: unknown) => void) | undefined;
  let openCount = 0;
  const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
  const open: OpenSubscription = (e) => {
    openCount += 1;
    if (queue.length > 0) return Promise.reject(queue.shift());
    emit = e;
    return Promise.resolve({ unsubscribe });
  };
  return {
    open,
    unsubscribe,
    push: (raw: unknown) => emit?.(raw),
    failNext: (error: unknown) => queue.push(error),
    get openCount() {
      return openCount;
    },
  };
}

describe("HyperliquidTransport — 首订未 ack 时断线的退避重 open（SIGLA-1115）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("🔴 同 key 两个消费者：断线拒收 → 都收到错误 → 退避后重 open 一次 → 都收到新帧", async () => {
    const t = new HyperliquidTransport();
    const closed = connectionClosed();
    const ch = makeFlakyChannel(closed);
    const a = vi.fn();
    const b = vi.fn();
    const onErrorA = vi.fn();
    const onErrorB = vi.fn();

    t.shared("userFills:0xabc", ch.open, a, onErrorA);
    t.shared("userFills:0xabc", ch.open, b, onErrorB);
    await settle();

    expect(onErrorA).toHaveBeenCalledWith(closed);
    expect(onErrorB).toHaveBeenCalledWith(closed);
    expect(t.activeChannelCount()).toBe(1); // state 保留，消费者没被丢
    expect(ch.openCount).toBe(1);

    vi.advanceTimersByTime(999);
    expect(ch.openCount).toBe(1);
    vi.advanceTimersByTime(1);
    expect(ch.openCount).toBe(2);
    await settle();

    ch.push({ seq: 1 });
    expect(a).toHaveBeenCalledWith({ seq: 1 });
    expect(b).toHaveBeenCalledWith({ seq: 1 });
  });

  it("连续断线拒收逐次翻倍退避，封顶 30s", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFlakyChannel(...Array.from({ length: 7 }, connectionClosed));
    t.shared("userFills:0xabc", ch.open, vi.fn(), vi.fn());
    await settle();

    for (const delayMs of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      const before = ch.openCount;
      vi.advanceTimersByTime(delayMs - 1);
      expect(ch.openCount).toBe(before);
      vi.advanceTimersByTime(1);
      expect(ch.openCount).toBe(before + 1);
      await settle();
    }
    expect(vi.getTimerCount()).toBe(0); // 第 8 次 open 成功，不再排重 open
  });

  it("成功 open 后退避计数归零：同一 state 下一轮断线拒收仍从 1s 起", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFlakyChannel(connectionClosed(), connectionClosed());
    const off = t.shared("userFills:0xabc", ch.open, vi.fn());
    await settle();
    vi.advanceTimersByTime(1_000);
    await settle();
    vi.advanceTimersByTime(2_000);
    await settle();
    expect(ch.openCount).toBe(3); // 第 3 次成功

    // closing 期间加入的新 consumer 复用同一 state，旧 unsubscribe 完成后重开——这次再断线拒收。
    let finishClose: (() => void) | undefined;
    ch.unsubscribe.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishClose = resolve;
        }),
    );
    off();
    t.shared("userFills:0xabc", ch.open, vi.fn());
    ch.failNext(connectionClosed());
    finishClose?.();
    await settle();
    expect(ch.openCount).toBe(4);

    vi.advanceTimersByTime(999);
    expect(ch.openCount).toBe(4);
    vi.advanceTimersByTime(1);
    expect(ch.openCount).toBe(5);
  });

  it.each([
    ["服务端显式拒收", new WebSocketRequestError("Already subscribed", { request: {} })],
    [
      "客户端限额",
      new WebSocketRequestError("Cannot track more than 10 total users", { request: {} }),
    ],
    [
      "永久断开",
      new WebSocketRequestError("WebSocket connection permanently terminated", { request: {} }),
    ],
    ["超时", new WebSocketRequestError("Request timed out after 10000 ms", { request: {} })],
    ["非 SDK 错误", new Error("WebSocket connection closed")],
  ])("%s：不重 open，errorHandlers 照常收到，state 删除", async (_label, error) => {
    const t = new HyperliquidTransport();
    const ch = makeFlakyChannel(error);
    const onError = vi.fn();
    t.shared("userFills:0xabc", ch.open, vi.fn(), onError);
    await settle();

    expect(onError).toHaveBeenCalledWith(error);
    expect(t.activeChannelCount()).toBe(0);
    vi.advanceTimersByTime(REOPEN_HORIZON_MS);
    await settle();
    expect(ch.openCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("退避中全部 release：不留 timer，等再久也不再 open", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFlakyChannel(connectionClosed());
    const offA = t.shared("userFills:0xabc", ch.open, vi.fn());
    const offB = t.shared("userFills:0xabc", ch.open, vi.fn());
    await settle();
    expect(vi.getTimerCount()).toBe(1);

    offA();
    expect(vi.getTimerCount()).toBe(1);
    offB();
    expect(vi.getTimerCount()).toBe(0);
    expect(t.activeChannelCount()).toBe(0);

    vi.advanceTimersByTime(REOPEN_HORIZON_MS);
    await settle();
    expect(ch.openCount).toBe(1);
  });

  it("errorHandler 内同步退订：timer 随之清掉", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFlakyChannel(connectionClosed());
    const off: () => void = t.shared("userFills:0xabc", ch.open, vi.fn(), () => off());
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    expect(t.activeChannelCount()).toBe(0);
  });

  it("退避中新 consumer 加入：立即 open 且只 open 一次，原 timer 作废", async () => {
    const t = new HyperliquidTransport();
    const ch = makeFlakyChannel(connectionClosed());
    const early = vi.fn();
    t.shared("userFills:0xabc", ch.open, early);
    await settle();
    expect(ch.openCount).toBe(1);

    const late = vi.fn();
    t.shared("userFills:0xabc", ch.open, late);
    expect(ch.openCount).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
    await settle();

    vi.advanceTimersByTime(REOPEN_HORIZON_MS);
    await settle();
    expect(ch.openCount).toBe(2);

    ch.push({ seq: 1 });
    expect(early).toHaveBeenCalledWith({ seq: 1 });
    expect(late).toHaveBeenCalledWith({ seq: 1 });
  });
});
