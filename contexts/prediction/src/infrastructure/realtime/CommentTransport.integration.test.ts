/**
 * CommentTransport —— refcount / 心跳 / 重连重订 / **切窗不重订**（照 `CryptoPriceTransport` 集成测）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CommentStreamRef } from "../../domain/value-objects/commentStream";
import type { CommentFrame } from "./commentFrame";
import { CommentTransport } from "./CommentTransport";
import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";

class FakeCommentSocket implements PolymarketSocket {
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
    return this.sent.filter((s) => s !== "PING").map((s) => JSON.parse(s) as unknown);
  }
  pings(): number {
    return this.sent.filter((s) => s === "PING").length;
  }
}

function makeHarness() {
  const sockets: FakeCommentSocket[] = [];
  const createSocket: PolymarketSocketFactory = () => {
    const s = new FakeCommentSocket();
    sockets.push(s);
    return s;
  };
  const transport = new CommentTransport({
    createSocket,
    reconnectBaseMs: 1_000,
    heartbeatMs: 30_000,
  });
  return { transport, sockets };
}

const series = (id: string): CommentStreamRef => ({ kind: "series", id });
const event = (id: string): CommentStreamRef => ({ kind: "event", id });

/** 订阅报文的期望形态——`filters` 是**不透明 JSON 字符串**，`parentEntityID` 是**数字**（照官网）。 */
const subscribeMessage = (parentEntityID: number, parentEntityType: string) => ({
  action: "subscribe",
  subscriptions: [
    {
      topic: "comments",
      type: "*",
      filters: JSON.stringify({ parentEntityID, parentEntityType }),
    },
  ],
});

const createdFrame = (id: string) => ({
  topic: "comments",
  type: "comment_created",
  payload: { id, createdAt: "2026-08-04T10:00:00Z", body: "gm" },
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("CommentTransport —— refcount（每条流一条 socket）", () => {
  it("同一条流两订阅者共享一条 socket 上的一次订阅；末个离场才关连接", () => {
    const { transport, sockets } = makeHarness();
    const seenA: CommentFrame[] = [];
    const seenB: CommentFrame[] = [];

    const offA = transport.subscribe(series("10684"), (f) => seenA.push(f));
    const offB = transport.subscribe(series("10684"), (f) => seenB.push(f));

    expect(sockets).toHaveLength(1);
    expect(transport.activeChannelCount()).toBe(1);

    sockets[0]!.open();
    expect(sockets[0]!.messages()).toEqual([subscribeMessage(10684, "Series")]);

    sockets[0]!.emit(createdFrame("1"));
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(1);

    offA();
    expect(transport.activeChannelCount()).toBe(1);
    expect(sockets[0]!.closed).toBe(false);
    offB();
    expect(transport.activeChannelCount()).toBe(0);
    expect(sockets[0]!.closed).toBe(true);
  });

  it("🔴 频道键含挂载体：`event:10684` 与 `series:10684` 是两条流，不许共用连接", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe(series("10684"), () => undefined);
    transport.subscribe(event("10684"), () => undefined);
    expect(sockets).toHaveLength(2);
    sockets[0]!.open();
    sockets[1]!.open();
    expect(sockets[0]!.messages()).toEqual([subscribeMessage(10684, "Series")]);
    expect(sockets[1]!.messages()).toEqual([subscribeMessage(10684, "Event")]);
  });

  it("退订幂等（重复调用不误关别人的连接）", () => {
    const { transport, sockets } = makeHarness();
    const off = transport.subscribe(series("1"), () => undefined);
    off();
    off();
    transport.subscribe(series("1"), () => undefined);
    expect(sockets).toHaveLength(2);
    expect(transport.activeChannelCount()).toBe(1);
  });
});

describe("CommentTransport —— updown 切窗（ADR-0088 D2 / R-A5）", () => {
  it("🔴 切窗 = 同一 series parent ⇒ 不重订、不重连（零 churn）", () => {
    const { transport, sockets } = makeHarness();
    // 窗口 A 的详情页挂上。
    const offA = transport.subscribe(series("10684"), () => undefined);
    sockets[0]!.open();
    // 切到窗口 B：新组件先订、旧组件后退（React 的挂载顺序），parentEntityID 不变。
    const offB = transport.subscribe(series("10684"), () => undefined);
    offA();

    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closed).toBe(false);
    // **只有第一次那条 subscribe**——重订会白抖一次，且同 socket 多订阅的语义未验。
    expect(sockets[0]!.messages()).toEqual([subscribeMessage(10684, "Series")]);
    offB();
  });
});

describe("CommentTransport —— 心跳与重连", () => {
  it("🔴 每 30s 发一条裸 PING（不发实测 ~85s 被静默关）", () => {
    const { transport, sockets } = makeHarness();
    transport.subscribe(series("1"), () => undefined);
    sockets[0]!.open();
    expect(sockets[0]!.pings()).toBe(0);
    vi.advanceTimersByTime(90_000);
    expect(sockets[0]!.pings()).toBe(3);
  });

  it("断线 → 退避重连 + **重连后自动重订**", () => {
    const { transport, sockets } = makeHarness();
    const seen: CommentFrame[] = [];
    transport.subscribe(series("10684"), (f) => seen.push(f));
    sockets[0]!.open();
    sockets[0]!.onclose?.();

    expect(sockets).toHaveLength(1); // 退避中，还没重连
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);

    sockets[1]!.open();
    expect(sockets[1]!.messages()).toEqual([subscribeMessage(10684, "Series")]);
    sockets[1]!.emit(createdFrame("2"));
    expect(seen).toHaveLength(1);
  });

  it("末个订阅者已离场 → 关连接不再重连（我方主动关）", () => {
    const { transport, sockets } = makeHarness();
    const off = transport.subscribe(series("1"), () => undefined);
    sockets[0]!.open();
    off();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.pings()).toBe(0);
  });
});

describe("CommentTransport —— 帧路由", () => {
  it("空 ack 帧 / PONG / 非 JSON / reaction_* 一律不喂给订阅者", () => {
    const { transport, sockets } = makeHarness();
    const seen: CommentFrame[] = [];
    transport.subscribe(series("1"), (f) => seen.push(f));
    sockets[0]!.open();

    sockets[0]!.emit("");
    sockets[0]!.emit("PONG");
    sockets[0]!.emit("{not json");
    sockets[0]!.emit({ topic: "comments", type: "reaction_created", payload: { id: "9" } });
    expect(seen).toEqual([]);

    sockets[0]!.emit({ topic: "comments", type: "comment_removed", payload: { id: "9" } });
    expect(seen).toEqual([{ kind: "removed", id: "9" }]);
  });
});
