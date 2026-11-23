/**
 * CryptoPriceTransport — Polymarket **RTDS 行情频道**（Chainlink 标的价）的 context 私有实时传输。
 *
 * symbol、订阅 envelope 与 frame decoder 归本 transport；per-key refcount、裸 PING、退避重连、重订和
 * generation guard 统一交给 `KeyedRtdsLifecycle`。每个 symbol 仍独占一条 socket（ADR-0065 A-9.3）。
 */
import type { Unsubscribe } from "@sigla/shared-kernel";

import { decodeCryptoPriceMessage, type CryptoPriceFrame } from "./cryptoPriceFrame";
import { KeyedRtdsLifecycle } from "./KeyedRtdsLifecycle";
import type { PolymarketSocketFactory } from "./polymarketSocket";

/** Polymarket RTDS（real-time data service）行情频道（免鉴权、不校验 Origin；findings/01 §B2/§C）。 */
export const POLYMARKET_RTDS_WS_URL = "wss://ws-live-data.polymarket.com";

/** Chainlink 行情 topic——**订阅时**用这个名字（回填帧回来时会变成 `crypto_prices`，见 cryptoPriceFrame）。 */
const CHAINLINK_TOPIC = "crypto_prices_chainlink";

export type CryptoPriceFrameHandler = (frame: CryptoPriceFrame) => void;

export interface CryptoPriceTransportOptions {
  readonly createSocket: PolymarketSocketFactory;
  readonly url?: string;
  /** 首次重连延迟（ms），指数退避基数。默认 1000。 */
  readonly reconnectBaseMs?: number;
  /** 重连延迟上限（ms）。默认 30000。 */
  readonly reconnectMaxMs?: number;
  /** 心跳 PING 间隔（ms）。默认 **30000**（🔴 实测值；文档写 5000，别照文档改）。 */
  readonly heartbeatMs?: number;
}

function buildCryptoSubscribeMessage(symbol: string): string {
  return JSON.stringify({
    action: "subscribe",
    subscriptions: [
      { topic: CHAINLINK_TOPIC, type: "update", filters: JSON.stringify({ symbol }) },
    ],
  });
}

function decodeCryptoMessage(data: string): CryptoPriceFrame | null {
  // 连接建立后服务端先发一个零长度帧；PONG 是心跳回执。两者都不是业务数据。
  if (data === "" || data === "PONG") return null;
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return null;
  }
  return decodeCryptoPriceMessage(payload);
}

export class CryptoPriceTransport {
  private readonly lifecycle: KeyedRtdsLifecycle<string, CryptoPriceFrame>;

  constructor(options: CryptoPriceTransportOptions) {
    this.lifecycle = new KeyedRtdsLifecycle({
      createSocket: options.createSocket,
      url: options.url ?? POLYMARKET_RTDS_WS_URL,
      channelKey: (symbol) => symbol,
      buildSubscribeMessage: buildCryptoSubscribeMessage,
      decodeMessage: decodeCryptoMessage,
      reconnectBaseMs: options.reconnectBaseMs ?? 1_000,
      reconnectMaxMs: options.reconnectMaxMs ?? 30_000,
      heartbeatMs: options.heartbeatMs ?? 30_000,
    });
  }

  /**
   * 订阅一个 symbol（`btc/usd` 形态）的行情帧（回填 + 增量）；返回幂等退订。
   * 首个订阅者建连、末个离场关连；同一 symbol 的订阅者共享一条 socket。
   */
  subscribe(symbol: string, handler: CryptoPriceFrameHandler): Unsubscribe {
    return this.lifecycle.subscribe(symbol, handler);
  }

  /** 活跃 symbol 数（= 有订阅者的 symbol 数）——供集成测断言 refcount。 */
  activeChannelCount(): number {
    return this.lifecycle.activeChannelCount();
  }
}
