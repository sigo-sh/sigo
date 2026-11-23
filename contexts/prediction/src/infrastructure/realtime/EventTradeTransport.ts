/** EventTradeTransport — event-scoped RTDS `activity/trades`，每个 event slug 独占一条 socket。 */
import type { Unsubscribe } from "@sigla/shared-kernel";

import type { PredictionEventTrade } from "../../domain/entities/PredictionEventTrade";
import { POLYMARKET_LIVE_DATA_WS_URL } from "./CommentTransport";
import { decodeEventTradeMessage, type EventTradeFrameScope } from "./eventTradeFrame";
import { KeyedRtdsLifecycle } from "./KeyedRtdsLifecycle";
import type { PolymarketSocketFactory } from "./polymarketSocket";

export type EventTradeConnectionState = "connecting" | "open" | "closed" | "degraded";

export interface EventTradeObserver {
  readonly onTrade: (trade: PredictionEventTrade) => void;
  readonly onStateChange: (state: EventTradeConnectionState) => void;
}

export interface EventTradeTransportOptions {
  readonly createSocket: PolymarketSocketFactory;
  readonly url?: string;
  readonly reconnectBaseMs?: number;
  readonly reconnectMaxMs?: number;
  readonly heartbeatMs?: number;
}

function buildEventTradeSubscribeMessage(scope: EventTradeFrameScope): string {
  return JSON.stringify({
    action: "subscribe",
    subscriptions: [
      {
        topic: "activity",
        type: "trades",
        filters: JSON.stringify({ event_slug: scope.eventSlug }),
      },
    ],
  });
}

export class EventTradeTransport {
  private readonly lifecycle: KeyedRtdsLifecycle<EventTradeFrameScope, PredictionEventTrade>;
  private readonly observers = new Map<string, Set<EventTradeObserver>>();
  private readonly degraded = new Set<string>();
  private readonly channelStates = new Map<string, EventTradeConnectionState>();

  constructor(options: EventTradeTransportOptions) {
    this.lifecycle = new KeyedRtdsLifecycle({
      createSocket: options.createSocket,
      url: options.url ?? POLYMARKET_LIVE_DATA_WS_URL,
      channelKey: (scope) => scope.eventSlug,
      buildSubscribeMessage: buildEventTradeSubscribeMessage,
      decodeMessage: (data, scope) => this.decode(data, scope),
      onSocketStateChange: (scope, state) => {
        if (state === "closed" && !this.degraded.has(scope.eventSlug)) {
          this.setState(scope.eventSlug, "closed");
        } else if (!this.degraded.has(scope.eventSlug)) this.setState(scope.eventSlug, "open");
      },
      heartbeatMs: options.heartbeatMs ?? 5_000,
      reconnectBaseMs: options.reconnectBaseMs ?? 1_000,
      reconnectMaxMs: options.reconnectMaxMs ?? 30_000,
    });
  }

  subscribe(scope: EventTradeFrameScope, observer: EventTradeObserver): Unsubscribe {
    const { eventSlug } = scope;
    let current = this.observers.get(eventSlug);
    if (current === undefined) {
      current = new Set();
      this.observers.set(eventSlug, current);
    }
    current.add(observer);
    const state = this.channelStates.get(eventSlug) ?? "connecting";
    this.channelStates.set(eventSlug, state);
    observer.onStateChange(state);
    const off = this.lifecycle.subscribe(scope, (trade) => observer.onTrade(trade));

    return () => {
      off();
      const observers = this.observers.get(eventSlug);
      observers?.delete(observer);
      if (observers?.size === 0) {
        this.observers.delete(eventSlug);
        this.degraded.delete(eventSlug);
        this.channelStates.delete(eventSlug);
      }
    };
  }

  activeChannelCount(): number {
    return this.lifecycle.activeChannelCount();
  }

  private decode(data: string, scope: EventTradeFrameScope): PredictionEventTrade | null {
    const { eventSlug } = scope;
    if (data === "" || data === "PONG") return null;
    if (this.degraded.has(eventSlug)) return null;
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      this.degrade(scope);
      return null;
    }
    const result = decodeEventTradeMessage(message, scope);
    if (result.kind === "trade") return result.trade;
    if (result.kind === "invalid") this.degrade(scope);
    return null;
  }

  private degrade(scope: EventTradeFrameScope): void {
    const { eventSlug } = scope;
    this.degraded.add(eventSlug);
    this.setState(eventSlug, "degraded");
    this.lifecycle.suspend(scope);
  }

  private setState(eventSlug: string, state: EventTradeConnectionState): void {
    this.channelStates.set(eventSlug, state);
    for (const observer of this.observers.get(eventSlug) ?? []) observer.onStateChange(state);
  }
}
