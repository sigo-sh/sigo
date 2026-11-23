import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CryptoPriceFrame } from "./cryptoPriceFrame";
import { CryptoPriceTransport } from "./CryptoPriceTransport";
import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";

/** 可编程 fake socket：录 send、暴露 on* 触发点、close() 同步回放 onclose（照 PolymarketTransport 集成测）。 */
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
  emit(data: unknown): void {
    this.onmessage?.(typeof data === "string" ? data : JSON.stringify(data));
  }
  /** send 过的非-PING 帧，parse 回对象。 */
  messages(): unknown[] {
    return this.sent.filter((s) => s !== "PING").map((s) => JSON.parse(s));
  }
}

function makeHarness() {
  const sockets: FakeRtdsSocket[] = [];
  const createSocket: PolymarketSocketFactory = () => {
    const s = new FakeRtdsSocket();
    sockets.push(s);
    return s;
  };
  const transport = new CryptoPriceTransport({
    createSocket,
    reconnectBaseMs: 1_000,
    heartbeatMs: 30_000,
  });
  return { transport, sockets };
}

const updateFrame = (symbol: string, fav: string, timestampMs: number) => ({
  payload: { full_accuracy_value: fav, symbol, timestamp: timestampMs, value: 1 },
  topic: "crypto_prices_chainlink",
  type: "update",
});

/** 订阅报文的期望形态——`filters` 是**不透明 JSON 字符串**，不是对象。 */
const subscribeMessage = (symbol: string) => ({
  action: "subscribe",
  subscriptions: [
    { topic: "crypto_prices_chainlink", type: "update", filters: JSON.stringify({ symbol }) },
  ],
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("CryptoPriceTransport — refcount（每 symbol 一条 socket）", () => {
  it("同一 symbol 两订阅者共享一条 socket 上的一次订阅；末个离场才关连接", () => {
    const { transport, sockets } = makeHarness();
    const seenA: CryptoPriceFrame[] = [];
    const seenB: CryptoPriceFrame[] = [];

    const offA = transport.subscribe("btc/usd", (f) => seenA.push(f));
    const offB = transport.subscribe("btc/usd", (f) => seenB.push(f));

    expect(sockets).toHaveLength(1);
    expect(transport.activeChannelCount()).toBe(1);

    sockets[0]!.open();
    // 只发一条 subscribe——第二个订阅者命中既有连接，不重订（1:1 约束下重订会白抖一次回填）。
    expect(sockets[0]!.messages()).toEqual([subscribeMessage("btc/usd")]);

    // 一帧 fan-out 给两个订阅者。
    sockets[0]!.emit(updateFrame("btc/usd", "1000000000000000000", 111));
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(1);
    expect(seenA[0]!.kind).toBe("update");
    expect(seenA[0]!.symbol).toBe("btc/usd");

    offA();
    expect(transport.activeChannelCount()).toBe(1);
    expect(sockets[0]!.closed).toBe(false);

    offB();
    expect(transport.activeChannelCount()).toBe(0);
    expect(sockets[0]!.closed).toBe(true);
  });

  it("🔴 两个不同 symbol 各得一条 socket —— 绝不共用（RTDS 连接:订阅 = 1:1）", () => {
    // 这条锁死 ADR-0065 A-9.3。实测：同 socket 上后订的 symbol 会**替换**先订的
    // ⇒ 若照 market channel 做单 socket fan-out，线上只有最后一个 symbol 有数据，
    // 而详情页一次只看一个标的 ⇒ 静默半瘫且测试全绿。
    const { transport, sockets } = makeHarness();
    transport.subscribe("btc/usd", vi.fn());
    transport.subscribe("eth/usd", vi.fn());

    expect(sockets).toHaveLength(2);
    expect(transport.activeChannelCount()).toBe(2);

    sockets[0]!.open();
    sockets[1]!.open();
    // 每条 socket 上恰好一条 subscribe，且各订各的 symbol。
    expect(sockets[0]!.messages()).toEqual([subscribeMessage("btc/usd")]);
    expect(sockets[1]!.messages()).toEqual([subscribeMessage("eth/usd")]);
  });

  it("退订一个 symbol 不影响另一个 symbol 的连接", () => {
    const { transport, sockets } = makeHarness();
    const offBtc = transport.subscribe("btc/usd", vi.fn());
    const seenEth: CryptoPriceFrame[] = [];
    transport.subscribe("eth/usd", (f) => seenEth.push(f));
    sockets[0]!.open();
    sockets[1]!.open();

    offBtc();
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets[1]!.closed).toBe(false);
    expect(transport.activeChannelCount()).toBe(1);

    sockets[1]!.emit(updateFrame("eth/usd", "2000000000000000000", 222));
    expect(seenEth).toHaveLength(1);
  });

  it("退订幂等——重复调用不误关别人的连接", () => {
    const { transport, sockets } = makeHarness();
    const off = transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();
    off();
    off();
    transport.subscribe("btc/usd", vi.fn()); // 重新订 → 新连接
    expect(sockets).toHaveLength(2);
    expect(transport.activeChannelCount()).toBe(1);
  });
});

describe("CryptoPriceTransport — 帧解码与容忍", () => {
  it("回填首帧到达订阅者（topic 是 crypto_prices，非订阅用的 chainlink topic）", () => {
    const { transport, sockets } = makeHarness();
    const seen: CryptoPriceFrame[] = [];
    transport.subscribe("btc/usd", (f) => seen.push(f));
    sockets[0]!.open();

    sockets[0]!.emit({
      payload: {
        data: [
          { timestamp: 1, value: 100 },
          { timestamp: 2, value: 101 },
        ],
        symbol: "btc/usd",
      },
      topic: "crypto_prices",
      type: "subscribe",
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.kind).toBe("backfill");
    expect(seen[0]!.points).toHaveLength(2);
  });

  it("空帧 / PONG / 非 JSON / 杂帧都不崩、不误发给订阅者", () => {
    const { transport, sockets } = makeHarness();
    const seen: CryptoPriceFrame[] = [];
    transport.subscribe("btc/usd", (f) => seen.push(f));
    sockets[0]!.open();

    // 连接建立后服务端先发一个**零长度帧**（实测）——直接 JSON.parse 会抛。
    expect(() => sockets[0]!.emit("")).not.toThrow();
    expect(() => sockets[0]!.emit("PONG")).not.toThrow();
    expect(() => sockets[0]!.emit("not json")).not.toThrow();
    expect(() => sockets[0]!.emit({ hello: "world" })).not.toThrow();
    expect(seen).toHaveLength(0);
  });
});

describe("CryptoPriceTransport — 重连 + 重订阅 + 心跳", () => {
  it("意外断线 → 退避后新建 socket 并重订同一 symbol，帧恢复（US 13）", () => {
    const { transport, sockets } = makeHarness();
    const seen: CryptoPriceFrame[] = [];
    transport.subscribe("btc/usd", (f) => seen.push(f));
    sockets[0]!.open();

    sockets[0]!.onclose?.(); // 意外断线（非我方 close）
    expect(sockets).toHaveLength(1); // 尚未重连

    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);

    sockets[1]!.open();
    expect(sockets[1]!.messages()).toEqual([subscribeMessage("btc/usd")]);

    sockets[1]!.emit(updateFrame("btc/usd", "3000000000000000000", 333));
    expect(seen).toHaveLength(1);
  });

  it("重连退避是指数的（1s → 2s → 4s）", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();

    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);

    // 第二次断线：1s 不够，2s 才建。
    sockets[1]!.onclose?.();
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(3);

    // 第三次：4s。
    sockets[2]!.onclose?.();
    vi.advanceTimersByTime(3_000);
    expect(sockets).toHaveLength(3);
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(4);
  });

  it("重连成功后退避计数归零（下一次断线又从 1s 起）", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();

    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(1_000);
    sockets[1]!.open(); // 连上 → reconnectAttempts 归零

    sockets[1]!.onclose?.();
    vi.advanceTimersByTime(1_000); // 又是 1s 而非 2s
    expect(sockets).toHaveLength(3);
  });

  it("重连后旧 socket 迟到的 onclose 被身份守卫丢弃，不误建第三条连接", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();

    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(1_000);
    sockets[1]!.open();
    expect(sockets).toHaveLength(2);

    sockets[0]!.onclose?.(); // 旧 socket 迟到的回调
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
  });

  it("我方主动关（末个订阅者离场）不触发重连", () => {
    const { transport, sockets } = makeHarness();
    const off = transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();
    off(); // close() 会同步回放 onclose

    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1); // 未重连
  });

  it("🔴 心跳按实测 ~30s，不按文档的 5s", () => {
    // 文档写 5s、两轮独立抓包都是 ~30s（本域文档≠实现第 4 例）。
    // 按文档设超时会误判断线，故这条同时锁住「默认值是 30s」。
    const { transport, sockets } = makeHarness();
    transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();

    vi.advanceTimersByTime(5_000);
    expect(sockets[0]!.sent).not.toContain("PING"); // 5s 时不该发

    vi.advanceTimersByTime(25_000);
    expect(sockets[0]!.sent).toContain("PING"); // 30s 时发
  });

  it("连接关闭后心跳停止（不往死 socket 上打 PING）", () => {
    const { transport, sockets } = makeHarness();
    const off = transport.subscribe("btc/usd", vi.fn());
    sockets[0]!.open();
    off();

    const before = sockets[0]!.sent.length;
    vi.advanceTimersByTime(120_000);
    expect(sockets[0]!.sent).toHaveLength(before);
  });
});
