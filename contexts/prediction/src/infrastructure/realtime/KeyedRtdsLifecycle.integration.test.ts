import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KeyedRtdsLifecycle } from "./KeyedRtdsLifecycle";
import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";

class FakeRtdsSocket implements PolymarketSocket {
  readonly sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.onclose?.();
  }

  open(): void {
    this.onopen?.();
  }

  emit(data: string): void {
    this.onmessage?.(data);
  }
}

function makeHarness() {
  const sockets: FakeRtdsSocket[] = [];
  const createSocket: PolymarketSocketFactory = () => {
    const socket = new FakeRtdsSocket();
    sockets.push(socket);
    return socket;
  };
  const lifecycle = new KeyedRtdsLifecycle<string, string>({
    createSocket,
    url: "wss://rtds.test",
    channelKey: (key) => key,
    buildSubscribeMessage: (key) => `SUBSCRIBE:${key}`,
    decodeMessage: (data) => (data.startsWith("DATA:") ? data.slice(5) : null),
    heartbeatMs: 30_000,
    reconnectBaseMs: 1_000,
    reconnectMaxMs: 30_000,
  });
  return { lifecycle, sockets };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("KeyedRtdsLifecycle — refcount", () => {
  it("同一 key 的订阅者共享一条 socket，末个订阅者离场才关闭", () => {
    const { lifecycle, sockets } = makeHarness();
    const seenA: string[] = [];
    const seenB: string[] = [];

    const offA = lifecycle.subscribe("btc", (frame) => seenA.push(frame));
    const offB = lifecycle.subscribe("btc", (frame) => seenB.push(frame));

    expect(sockets).toHaveLength(1);
    expect(lifecycle.activeChannelCount()).toBe(1);
    sockets[0]!.open();
    expect(sockets[0]!.sent).toEqual(["SUBSCRIBE:btc"]);

    sockets[0]!.emit("DATA:100");
    expect(seenA).toEqual(["100"]);
    expect(seenB).toEqual(["100"]);

    offA();
    expect(sockets[0]!.closed).toBe(false);
    offB();
    expect(sockets[0]!.closed).toBe(true);
    expect(lifecycle.activeChannelCount()).toBe(0);
  });

  it("不同 key 各自使用一条 socket，帧不会跨 key", () => {
    const { lifecycle, sockets } = makeHarness();
    const seenBtc: string[] = [];
    const seenEth: string[] = [];

    lifecycle.subscribe("btc", (frame) => seenBtc.push(frame));
    lifecycle.subscribe("eth", (frame) => seenEth.push(frame));

    expect(sockets).toHaveLength(2);
    sockets[0]!.open();
    sockets[1]!.open();
    expect(sockets[0]!.sent).toEqual(["SUBSCRIBE:btc"]);
    expect(sockets[1]!.sent).toEqual(["SUBSCRIBE:eth"]);

    sockets[0]!.emit("DATA:100");
    expect(seenBtc).toEqual(["100"]);
    expect(seenEth).toEqual([]);
  });
});

describe("KeyedRtdsLifecycle — heartbeat", () => {
  it("连接打开后按间隔发送裸 PING，关闭后停止", () => {
    const { lifecycle, sockets } = makeHarness();
    const off = lifecycle.subscribe("btc", () => undefined);
    sockets[0]!.open();

    vi.advanceTimersByTime(90_000);
    expect(sockets[0]!.sent.filter((data) => data === "PING")).toHaveLength(3);

    off();
    vi.advanceTimersByTime(90_000);
    expect(sockets[0]!.sent.filter((data) => data === "PING")).toHaveLength(3);
  });
});

describe("KeyedRtdsLifecycle — reconnect", () => {
  it("协议降级 suspend 后关闭 socket 且不再重连；新挂载可重建", () => {
    const { lifecycle, sockets } = makeHarness();
    const off = lifecycle.subscribe("btc", () => undefined);
    sockets[0]!.open();

    lifecycle.suspend("btc");
    vi.advanceTimersByTime(60_000);

    expect(sockets[0]!.closed).toBe(true);
    expect(sockets).toHaveLength(1);
    expect(lifecycle.activeChannelCount()).toBe(1);

    off();
    lifecycle.subscribe("btc", () => undefined);
    expect(sockets).toHaveLength(2);
  });

  it("意外关闭后指数退避重连，并在新连接 open 时重订", () => {
    const { lifecycle, sockets } = makeHarness();
    const seen: string[] = [];
    lifecycle.subscribe("btc", (frame) => seen.push(frame));
    sockets[0]!.open();

    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    sockets[1]!.onclose?.();
    vi.advanceTimersByTime(1_999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    sockets[2]!.open();
    expect(sockets[2]!.sent).toEqual(["SUBSCRIBE:btc"]);
    sockets[2]!.emit("DATA:101");
    expect(seen).toEqual(["101"]);
  });

  it("退避期间末个订阅者离场会取消重连", () => {
    const { lifecycle, sockets } = makeHarness();
    const off = lifecycle.subscribe("btc", () => undefined);
    sockets[0]!.open();
    sockets[0]!.onclose?.();

    off();
    vi.advanceTimersByTime(60_000);

    expect(sockets).toHaveLength(1);
    expect(lifecycle.activeChannelCount()).toBe(0);
  });

  it("旧 generation 的迟到 open、frame 与 close 不会进入新消费者", () => {
    const { lifecycle, sockets } = makeHarness();
    const seen: string[] = [];
    lifecycle.subscribe("btc", (frame) => seen.push(frame));
    sockets[0]!.open();
    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(1_000);
    sockets[1]!.open();

    sockets[0]!.open();
    sockets[0]!.emit("DATA:stale");
    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(60_000);
    sockets[1]!.emit("DATA:current");

    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.sent).toEqual(["SUBSCRIBE:btc"]);
    expect(seen).toEqual(["current"]);
  });
});
