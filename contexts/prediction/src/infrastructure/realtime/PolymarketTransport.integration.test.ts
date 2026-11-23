import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PolymarketPriceObservation } from "./marketFrame";
import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";
import { PolymarketTransport } from "./PolymarketTransport";

/** 可编程 fake socket：录 send、暴露 on* 触发点、close() 同步回放 onclose（对照 FakeSubscriptionClient）。 */
class FakeMarketSocket implements PolymarketSocket {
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
  const sockets: FakeMarketSocket[] = [];
  const createSocket: PolymarketSocketFactory = () => {
    const s = new FakeMarketSocket();
    sockets.push(s);
    return s;
  };
  const transport = new PolymarketTransport({
    createSocket,
    reconnectBaseMs: 1_000,
    heartbeatMs: 10_000,
  });
  return { transport, sockets };
}

const bookFrame = (assetId: string, bid: string, ask: string) => [
  {
    event_type: "book",
    asset_id: assetId,
    bids: [{ price: bid, size: "1" }],
    asks: [{ price: ask, size: "1" }],
  },
];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("PolymarketTransport — refcount fan-out（真 transport + fake socket）", () => {
  it("同一 token 两订阅者共享一条 socket 上的一次订阅；末个离场才退订并关连接", () => {
    const { transport, sockets } = makeHarness();
    const seenA: PolymarketPriceObservation[] = [];
    const seenB: PolymarketPriceObservation[] = [];

    const offA = transport.subscribe("tokA", (o) => seenA.push(o));
    const offB = transport.subscribe("tokA", (o) => seenB.push(o));

    // 一条 socket、一个 channel（refcount=2）。
    expect(sockets).toHaveLength(1);
    expect(transport.activeChannelCount()).toBe(1);

    sockets[0]!.open();
    // 连上后一次性重订当前全集（含 initial_dump 拿快照）。
    expect(sockets[0]!.messages()).toEqual([
      { assets_ids: ["tokA"], type: "market", initial_dump: true },
    ]);

    // 一帧 fan-out 给两个订阅者。
    sockets[0]!.emit(bookFrame("tokA", "0.50", "0.54"));
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(1);
    expect(seenA[0]).toEqual({
      assetId: "tokA",
      bestBid: "0.50",
      bestAsk: "0.54",
      lastTradePrice: null,
    });

    // 退第一个订阅者：channel 仍在、socket 不关。
    offA();
    expect(transport.activeChannelCount()).toBe(1);
    expect(sockets[0]!.closed).toBe(false);

    // 退最后一个：发 unsubscribe + 关连接。
    offB();
    expect(transport.activeChannelCount()).toBe(0);
    expect(sockets[0]!.messages()).toContainEqual({
      operation: "unsubscribe",
      assets_ids: ["tokA"],
    });
    expect(sockets[0]!.closed).toBe(true);
  });

  it("多个不同 token 共享同一条 socket；开连接后新增 token 走增量 subscribe", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("tokA", vi.fn());
    transport.subscribe("tokB", vi.fn());

    expect(sockets).toHaveLength(1); // 一条连接承载多 token
    expect(transport.activeChannelCount()).toBe(2);

    sockets[0]!.open();
    expect(sockets[0]!.messages()).toEqual([
      { assets_ids: ["tokA", "tokB"], type: "market", initial_dump: true },
    ]);

    // 开连接后新增 → 增量 subscribe op（不重连）。
    transport.subscribe("tokC", vi.fn());
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.messages()).toContainEqual({ operation: "subscribe", assets_ids: ["tokC"] });
  });

  it("未知 token 的帧不崩、被丢弃（冷启动/杂帧容忍）", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("tokA", vi.fn());
    sockets[0]!.open();
    expect(() => sockets[0]!.emit(bookFrame("unknown", "0.1", "0.2"))).not.toThrow();
    expect(() => sockets[0]!.emit("PONG")).not.toThrow();
    expect(() => sockets[0]!.emit("not json")).not.toThrow();
  });
});

describe("PolymarketTransport — 重连 + 重订阅 + 心跳", () => {
  it("意外断线 → 退避后新建 socket 并重订全部 token，帧恢复", () => {
    const { transport, sockets } = makeHarness();
    const seen: PolymarketPriceObservation[] = [];
    transport.subscribe("tokA", (o) => seen.push(o));
    sockets[0]!.open();

    // 意外断线（非我方 close）。
    sockets[0]!.onclose?.();
    expect(sockets).toHaveLength(1); // 尚未重连

    // 退避到点 → 新 socket。
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);

    sockets[1]!.open();
    // 重连后重订当前全集。
    expect(sockets[1]!.messages()).toEqual([
      { assets_ids: ["tokA"], type: "market", initial_dump: true },
    ]);

    // 帧在新连接上恢复给原订阅者。
    sockets[1]!.emit(bookFrame("tokA", "0.6", "0.62"));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.bestBid).toBe("0.6");
  });

  it("重连后旧 socket 迟到的 onclose 被身份守卫丢弃，不误关新连接、不重复退避", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("tokA", vi.fn());
    sockets[0]!.open();

    sockets[0]!.onclose?.(); // 断线
    vi.advanceTimersByTime(1_000);
    sockets[1]!.open(); // 新连接就位
    expect(sockets).toHaveLength(2);

    // 旧 socket 迟到的 onclose 再触发一次 → 被守卫忽略，不排新的重连。
    sockets[0]!.onclose?.();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2); // 未误建第三条连接

    // 新连接仍正常收帧。
    const seen: PolymarketPriceObservation[] = [];
    transport.subscribe("tokA", (o) => seen.push(o));
    sockets[1]!.emit(bookFrame("tokA", "0.7", "0.72"));
    expect(seen).toHaveLength(1);
  });

  it("连上后每 10s 发 PING 心跳", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe("tokA", vi.fn());
    sockets[0]!.open();

    vi.advanceTimersByTime(10_000);
    expect(sockets[0]!.sent).toContain("PING");
  });

  it("只有盘口订阅时意外断线 → 退避后重连并重订阅", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribeBook("tokBook", vi.fn());
    sockets[0]!.open();

    sockets[0]!.onclose?.();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);

    sockets[1]!.open();
    expect(sockets[1]!.messages()).toEqual([
      { assets_ids: ["tokBook"], type: "market", initial_dump: true },
    ]);
  });

  it("只有盘口订阅时断线退避期间归零 → 取消待执行的重连", () => {
    const { transport, sockets } = makeHarness();
    const unsubscribe = transport.subscribeBook("tokBook", vi.fn());
    sockets[0]!.open();

    sockets[0]!.onclose?.();
    expect(vi.getTimerCount()).toBe(1);

    unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });
});

describe("PolymarketTransport — 盘口深度订阅（价与盘口共享同一条 socket 订阅）", () => {
  const YES = "tokYes";

  it("价与盘口订同一 token → 只发一次 subscribe（共享 channel，不重复订）", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe(YES, () => {});
    sockets[0]!.open();
    transport.subscribeBook(YES, () => {});

    expect(transport.activeChannelCount()).toBe(1);
    // onopen 的 sendSubscribeAll 一条；subscribeBook 命中既有 channel ⇒ 不再发增量 subscribe。
    const subs = sockets[0]!
      .messages()
      .filter((m) => (m as { operation?: string }).operation === "subscribe");
    expect(subs).toHaveLength(0);
  });

  it("⚠️ 退订价格不得掐掉仍在用的盘口订阅（refcount 判据 = 两类并集）", () => {
    const { transport, sockets } = makeHarness();
    const offPrice = transport.subscribe(YES, () => {});
    sockets[0]!.open();
    transport.subscribeBook(YES, () => {});

    offPrice(); // 价格订阅者走了，盘口还在

    const unsubs = sockets[0]!
      .messages()
      .filter((m) => (m as { operation?: string }).operation === "unsubscribe");
    expect(unsubs).toHaveLength(0); // 一条 unsubscribe 都不该发
    expect(transport.activeChannelCount()).toBe(1);
    expect(sockets[0]!.closed).toBe(false); // socket 也不该关

    // 盘口帧仍要能到达
    let got = 0;
    transport.subscribeBook(YES, () => (got += 1));
    sockets[0]!.emit(bookFrame(YES, "0.4", "0.5"));
    expect(got).toBe(1);
  });

  it("两类订阅者同时归零 → 才发 unsubscribe 并关连接", () => {
    const { transport, sockets } = makeHarness();
    const offPrice = transport.subscribe(YES, () => {});
    sockets[0]!.open();
    const offBook = transport.subscribeBook(YES, () => {});

    offPrice();
    offBook();

    const unsubs = sockets[0]!
      .messages()
      .filter((m) => (m as { operation?: string }).operation === "unsubscribe");
    expect(unsubs).toHaveLength(1);
    expect(transport.activeChannelCount()).toBe(0);
    expect(sockets[0]!.closed).toBe(true);
  });

  it("盘口 handler 收到快照事件，且档位序已归一为最优价优先", () => {
    const { transport, sockets } = makeHarness();
    const seen: unknown[] = [];
    transport.subscribeBook(YES, (e) => seen.push(e));
    sockets[0]!.open();
    // 线上真实序：bids 升 / asks 降（最优在末档）
    sockets[0]!.emit([
      {
        event_type: "book",
        asset_id: YES,
        timestamp: "100",
        bids: [
          { price: "0.001", size: "999" },
          { price: "0.58", size: "10" },
        ],
        asks: [
          { price: "0.999", size: "999" },
          { price: "0.59", size: "10" },
        ],
      },
    ]);
    expect(seen).toHaveLength(1);
    const e = seen[0] as {
      kind: string;
      ladder: { bids: { price: { toFixed: (n: number) => string } }[] };
    };
    expect(e.kind).toBe("snapshot");
    expect(e.ladder.bids[0]!.price.toFixed(2)).toBe("0.58"); // 非线上首档 0.001
  });

  it("只有价格订阅者时，盘口解码整个跳过（不误发事件给已退订的盘口 handler）", () => {
    const { transport, sockets } = makeHarness();
    const seen: PolymarketPriceObservation[] = [];
    transport.subscribe(YES, (o) => seen.push(o));
    sockets[0]!.open();
    const offBook = transport.subscribeBook(YES, () => {
      throw new Error("盘口 handler 已退订，不该再被调用");
    });
    offBook();
    expect(() => sockets[0]!.emit(bookFrame(YES, "0.4", "0.5"))).not.toThrow();
    expect(seen).toHaveLength(1); // 价格路照常
  });
});
