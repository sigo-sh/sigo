import { afterEach, describe, expect, it, vi } from "vitest";

import { EventTradeTransport, type EventTradeConnectionState } from "./EventTradeTransport";
import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";

const EVENT_SLUG = "us-announces-end-of-iranian-blockade-byptptpt-20260713152715080";
const TRANSACTION_HASH = "0xd0c4e79c748791500e73180d5ffb7d1dea25639b11aa2f9dbda70f730cd0163d";
const CONDITION_ID = "0x5dc212b712dcf514432221436140eec9717aea8f9fbead457c858d14ee519b90";
const ASSET_ID = "105018125001683421642188507083357166141411975719572822588636238221967305408092";
const SCOPE = {
  eventSlug: EVENT_SLUG,
  allowedConditionIds: [CONDITION_ID],
  allowedAssetIds: [ASSET_ID],
};

class FakeEventTradeSocket implements PolymarketSocket {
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
  emit(payload: unknown): void {
    this.onmessage?.(typeof payload === "string" ? payload : JSON.stringify(payload));
  }
}

function spikeFrame(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    connection_id: "<redacted-connection>",
    topic: "activity",
    type: "trades",
    timestamp: 1_786_100_704_987,
    payload: {
      asset: ASSET_ID,
      bio: "",
      conditionId: CONDITION_ID,
      eventSlug: EVENT_SLUG,
      icon: "https://images.example/event.png",
      name: "maker-one",
      outcome: "Yes",
      outcomeIndex: 0,
      price: 0.123,
      profileImage: "https://images.example/maker-one.png",
      proxyWallet: "0x1111111111111111111111111111111111111111",
      pseudonym: "Calm-Market",
      side: "BUY",
      size: 100.07,
      slug: "underlying-market-slug",
      timestamp: 1_786_100_704,
      title: "US announces end of Iranian blockade by August 7, 2026?",
      transactionHash: TRANSACTION_HASH,
      ...overrides,
    },
  };
}

afterEach(() => vi.useRealTimers());

describe("EventTradeTransport", () => {
  it("按 event 独占 socket，发送实测 envelope 与裸 PING，并发布 payload trade time", () => {
    vi.useFakeTimers();
    const sockets: FakeEventTradeSocket[] = [];
    const createSocket: PolymarketSocketFactory = () => {
      const socket = new FakeEventTradeSocket();
      sockets.push(socket);
      return socket;
    };
    const transport = new EventTradeTransport({ createSocket, heartbeatMs: 5_000 });
    const trades: string[] = [];
    const states: EventTradeConnectionState[] = [];

    const off = transport.subscribe(SCOPE, {
      onTrade: (trade) => trades.push(trade.timestamp.toFixed()),
      onStateChange: (state) => states.push(state),
    });
    sockets[0]!.open();
    sockets[0]!.emit(spikeFrame());
    vi.advanceTimersByTime(5_000);

    expect(sockets).toHaveLength(1);
    expect(JSON.parse(sockets[0]!.sent[0]!)).toEqual({
      action: "subscribe",
      subscriptions: [
        {
          topic: "activity",
          type: "trades",
          filters: JSON.stringify({ event_slug: EVENT_SLUG }),
        },
      ],
    });
    expect(sockets[0]!.sent[1]).toBe("PING");
    expect(states).toContain("open");
    expect(trades).toEqual(["1786100704"]);

    off();
  });

  it("未知 schema、非法金融值与 event slug 串流都 fail closed 并永久降级", () => {
    const sockets: FakeEventTradeSocket[] = [];
    const createSocket: PolymarketSocketFactory = () => {
      const socket = new FakeEventTradeSocket();
      sockets.push(socket);
      return socket;
    };
    const transport = new EventTradeTransport({ createSocket });
    const trades: string[] = [];
    const states: EventTradeConnectionState[] = [];
    transport.subscribe(SCOPE, {
      onTrade: (trade) => trades.push(trade.transactionHash),
      onStateChange: (state) => states.push(state),
    });
    sockets[0]!.open();

    sockets[0]!.emit(spikeFrame({ eventSlug: "another-event" }));
    sockets[0]!.emit(spikeFrame({ price: Number.POSITIVE_INFINITY }));
    sockets[0]!.emit(spikeFrame({ proxyWallet: "not-a-wallet" }));
    sockets[0]!.emit(spikeFrame({ asset: "1" }));
    sockets[0]!.emit({ topic: "activity", type: "trades", payload: { nope: true } });
    sockets[0]!.emit(spikeFrame());

    expect(trades).toEqual([]);
    expect(states.at(-1)).toBe("degraded");
    expect(sockets[0]!.closed).toBe(true);
  });

  it("同 event 共享 refcount，不同 event 各有一条 socket", () => {
    const sockets: FakeEventTradeSocket[] = [];
    const createSocket: PolymarketSocketFactory = () => {
      const socket = new FakeEventTradeSocket();
      sockets.push(socket);
      return socket;
    };
    const transport = new EventTradeTransport({ createSocket });
    const observer = { onTrade: vi.fn(), onStateChange: vi.fn() };
    const lateObserver = { onTrade: vi.fn(), onStateChange: vi.fn() };

    const offA = transport.subscribe(SCOPE, observer);
    sockets[0]!.open();
    const offB = transport.subscribe(SCOPE, lateObserver);
    const offOther = transport.subscribe(
      {
        eventSlug: "btc-updown-5m-1786100700",
        allowedConditionIds: [CONDITION_ID],
        allowedAssetIds: [ASSET_ID],
      },
      observer,
    );

    expect(sockets).toHaveLength(2);
    expect(lateObserver.onStateChange).toHaveBeenLastCalledWith("open");
    offA();
    expect(transport.activeChannelCount()).toBe(2);
    offB();
    offOther();
    expect(transport.activeChannelCount()).toBe(0);
  });
});
