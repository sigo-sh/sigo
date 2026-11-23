import type { Candle, CandleFeed, CandleUnsubscribe } from "@sigla/shared-kernel";

import {
  deliverCandleBridgeJs,
  parseCandleBridgeRequest,
  type CandleBridgeDelivery,
} from "./candleBridgeProtocol";

/** Native 宿主拥有的 candle bridge；WebView 只发意图，不持有 HL client/connection。 */
export class NativeCandleBridge {
  private readonly subscriptions = new Map<string, CandleUnsubscribe>();
  private session = "";
  private injectJavaScript: ((script: string) => void) | undefined;
  private candleObserver: ((candles: ReadonlyArray<Candle>) => void) | undefined;

  constructor(private readonly feed: CandleFeed) {}

  attach(injectJavaScript: (script: string) => void): () => void {
    this.injectJavaScript = injectJavaScript;
    return () => {
      if (this.injectJavaScript === injectJavaScript) this.injectJavaScript = undefined;
    };
  }

  /**
   * 旁听本 bridge 转发给 WebView 的每一根 candle（snapshot + 实时）——OHLC 读数行据此取值，
   * 不额外向 HL 开第二条订阅（SIGLA-545）。只允许一个观察者，与 {@link attach} 同形。
   */
  observeCandles(observer: (candles: ReadonlyArray<Candle>) => void): () => void {
    this.candleObserver = observer;
    return () => {
      if (this.candleObserver === observer) this.candleObserver = undefined;
    };
  }

  startSession(session: string): void {
    this.releaseSubscriptions();
    this.session = session;
  }

  endSession(session: string): void {
    if (this.session !== session) return;
    this.releaseSubscriptions();
    this.session = "";
  }

  handleMessage(raw: string): void {
    const request = parseCandleBridgeRequest(raw);
    if (request === undefined || request.session !== this.session) return;

    if (request.kind === "unsubscribe") {
      this.subscriptions.get(request.subscriptionId)?.();
      this.subscriptions.delete(request.subscriptionId);
      return;
    }
    if (request.kind === "subscribe") {
      this.subscriptions.get(request.subscriptionId)?.();
      const release = this.feed.subscribeCandles(request.coin, request.interval, (candle) => {
        this.deliver(request.session, {
          session: request.session,
          kind: "candle",
          subscriptionId: request.subscriptionId,
          candle,
        });
      });
      this.subscriptions.set(request.subscriptionId, release);
      return;
    }

    void this.feed.getCandleSnapshot(request.request).then(
      (candles) => {
        this.deliver(request.session, {
          session: request.session,
          kind: "snapshot",
          requestId: request.requestId,
          candles,
        });
      },
      (error: unknown) => {
        this.deliver(request.session, {
          session: request.session,
          kind: "snapshotError",
          requestId: request.requestId,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  }

  dispose(): void {
    this.releaseSubscriptions();
    this.session = "";
  }

  private deliver(session: string, delivery: CandleBridgeDelivery): void {
    if (session !== this.session) return;
    if (delivery.kind === "snapshot") this.candleObserver?.(delivery.candles);
    if (delivery.kind === "candle") this.candleObserver?.([delivery.candle]);
    this.injectJavaScript?.(deliverCandleBridgeJs(delivery));
  }

  private releaseSubscriptions(): void {
    for (const release of this.subscriptions.values()) release();
    this.subscriptions.clear();
  }
}
