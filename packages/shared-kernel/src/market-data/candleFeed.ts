/**
 * CandleFeed —— shared-kernel 提供的 candle 读能力（历史快照 + 实时订阅）。
 *
 * 薄封装壳注入的 `InfoClient`（HTTP candleSnapshot）与共享 HL realtime（`candle` WS），
 * 解码用 `mapCandle`。零领域整形——消费方（TradingView datafeed 等）拿到的就是中立 `Candle`。
 */
import {
  HttpRequestError,
  type CandleSnapshotResponse,
  type InfoClient,
  type SubscriptionClient,
} from "@nktkas/hyperliquid";

import type { HyperliquidTransport } from "../hl-acl/HyperliquidTransport";
import { mapCandle, type Candle, type CandleInterval, type CandleSnapshotRequest } from "./Candle";

// 最多等 1/2/4 秒恢复瞬断，持续故障仍交给两壳原有错误通道。
const MAX_SNAPSHOT_RETRIES = 3;
const SNAPSHOT_RETRY_BASE_DELAY_MS = 1_000;

function isTransientSnapshotError(error: unknown): boolean {
  if (!(error instanceof HttpRequestError) || error.message === "Request aborted") return false;
  return error.response ? error.response.status >= 500 && error.response.status <= 599 : true;
}

export type Unsubscribe = () => void;

export interface CandleFeed {
  /** 历史 K 线快照（HL `candleSnapshot`，单次 ≤ 5000 根）。 */
  getCandleSnapshot(req: CandleSnapshotRequest): Promise<ReadonlyArray<Candle>>;
  /**
   * 订阅 (coin, interval) 实时 K 线（HL `candle` WS）。
   * 返回 Unsubscribe；连续多次调用同一 (coin, interval) 各自独立订阅，不内部 refcount。
   */
  subscribeCandles(
    coin: string,
    interval: CandleInterval,
    cb: (candle: Candle) => void,
  ): Unsubscribe;
}

export interface CandleFeedDeps {
  readonly infoClient: InfoClient;
  readonly subscriptionClient: SubscriptionClient;
  readonly transport: HyperliquidTransport;
}

/**
 * 用壳注入的共享 realtime 建一份 CandleFeed。相同 coin/interval 跨 context 自动 fan-out；
 * 本模块不拥有连接，也不保留 fallback singleton。
 */
export function createCandleFeed({
  infoClient,
  subscriptionClient,
  transport,
}: CandleFeedDeps): CandleFeed {
  return {
    async getCandleSnapshot(req: CandleSnapshotRequest): Promise<ReadonlyArray<Candle>> {
      const params: Parameters<InfoClient["candleSnapshot"]>[0] = {
        coin: req.coin,
        interval: req.interval,
        startTime: req.startTime,
        ...(req.endTime !== undefined ? { endTime: req.endTime } : {}),
      };
      let raw: CandleSnapshotResponse;
      for (let retry = 0; ; retry += 1) {
        try {
          raw = await infoClient.candleSnapshot(params);
          break;
        } catch (error) {
          if (retry >= MAX_SNAPSHOT_RETRIES || !isTransientSnapshotError(error)) throw error;
          await new Promise<void>((resolve) => {
            globalThis.setTimeout(resolve, SNAPSHOT_RETRY_BASE_DELAY_MS * 2 ** retry);
          });
        }
      }
      return raw.map(mapCandle);
    },

    subscribeCandles(
      coin: string,
      interval: CandleInterval,
      cb: (candle: Candle) => void,
    ): Unsubscribe {
      return transport.shared(
        `candle:${coin}:${interval}`,
        (emit, options) =>
          subscriptionClient.candle({ coin, interval }, (data) => emit(data), options),
        (raw) => {
          // SDK CandleEvent 与 CandleSnapshotResponse[number] 同 shape；mapCandle 通用对接。
          cb(mapCandle(raw as CandleSnapshotResponse[number]));
        },
      );
    },
  };
}
