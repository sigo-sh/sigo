// WebView datafeed 入口：TradingView 仍消费 CandleFeed，但实现经 RN bridge 请求宿主 runtime；
// WebView 不创建 HL client/connection，整个原生壳只保留 composition root 的共享 realtime。
// ⚠️ 本文件是**浏览器**代码，由 esbuild 独立打成 IIFE 随 chart assets 发，**不进 RN metro bundle**。
import type { CustomFormatters, IBasicDataFeed } from "@sigla/charting-library";
import { createCandleDatafeed, CUSTOM_FORMATTERS } from "@sigla/charting-library/datafeed";
import {
  DEFAULT_NUMBER_FORMAT,
  hlPriceMaxDecimals,
  isNumberFormat,
  numberFormatConfig,
  numberSeparators,
  type Candle,
  type CandleFeed,
  type CandleInterval,
  type CandleSnapshotRequest,
} from "@sigla/shared-kernel";

import {
  CANDLE_BRIDGE_TAG,
  type CandleBridgeDelivery,
  type CandleBridgeRequest,
} from "../src/screens/trade/chart/kline/candleBridgeProtocol";

interface DatafeedOptions {
  readonly coin: string;
  readonly szDecimals: number;
  /** 价格精度规则按市场类型分叉：perp = max(0, 6 - szDecimals)，spot = max(0, 8 - szDecimals)。 */
  readonly marketKind: "perp" | "spot";
  readonly bridgeSession: string;
  readonly displayName?: string;
  readonly onTrailingBar?: (timeMs: number, interval: CandleInterval) => void;
}

function postRequest(request: CandleBridgeRequest): void {
  globalThis.ReactNativeWebView.postMessage(JSON.stringify(request));
}

function createNativeCandleFeed(session: string): CandleFeed {
  let nextId = 0;
  const snapshots = new Map<
    string,
    { resolve: (candles: ReadonlyArray<Candle>) => void; reject: (error: Error) => void }
  >();
  const subscriptions = new Map<string, (candle: Candle) => void>();

  globalThis.__siglaCandleBridge = {
    receive(delivery) {
      if (delivery.session !== session) return;
      if (delivery.kind === "candle") {
        subscriptions.get(delivery.subscriptionId)?.(delivery.candle);
        return;
      }
      const pending = snapshots.get(delivery.requestId);
      if (pending === undefined) return;
      snapshots.delete(delivery.requestId);
      if (delivery.kind === "snapshot") pending.resolve(delivery.candles);
      else pending.reject(new Error(delivery.message));
    },
  };

  return {
    getCandleSnapshot(request: CandleSnapshotRequest): Promise<ReadonlyArray<Candle>> {
      const requestId = `snapshot:${++nextId}`;
      return new Promise((resolve, reject) => {
        snapshots.set(requestId, { resolve, reject });
        postRequest({ tag: CANDLE_BRIDGE_TAG, session, kind: "snapshot", requestId, request });
      });
    },
    subscribeCandles(coin, interval, callback) {
      const subscriptionId = `subscription:${++nextId}`;
      subscriptions.set(subscriptionId, callback);
      postRequest({
        tag: CANDLE_BRIDGE_TAG,
        session,
        kind: "subscribe",
        subscriptionId,
        coin,
        interval,
      });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        subscriptions.delete(subscriptionId);
        postRequest({
          tag: CANDLE_BRIDGE_TAG,
          session,
          kind: "unsubscribe",
          subscriptionId,
        });
      };
    },
  };
}

function createSiglaDatafeed(opts: DatafeedOptions): IBasicDataFeed {
  const feed = createNativeCandleFeed(opts.bridgeSession);
  // 价格展示小数位按交易对配置 + 市场类型（HL perp / spot 两套 max decimals 规则）。
  // datafeed 是多符号的（ADR-0085），但 mobile WebView 仍是单符号宿主——切币重建整个 WebView，
  // 故 resolver 无视传入 ticker、恒返回这一个符号。
  const spec = {
    symbol: opts.coin,
    displayName: opts.displayName ?? opts.coin,
    priceDecimals: hlPriceMaxDecimals(opts.szDecimals, opts.marketKind),
    feed,
  };
  return createCandleDatafeed({ symbolResolver: () => spec, onTrailingBar: opts.onTrailingBar });
}

interface ChartNumberFormatting {
  readonly custom_formatters: CustomFormatters;
  readonly numeric_formatting: { readonly decimal_sign: string };
}

/**
 * 数字格式档 → widget 构造期的两项分隔符选项（ADR-0168，与 web widget 同一份价格 formatter）。
 * WebView 是独立 JS 环境，kernel 门面在这里另有一份——先把宿主传进来的档位写进本环境的
 * `numberFormatConfig`，价格轴 formatter 才按用户档位出数。切档由宿主重建 host document 生效。
 */
function applyNumberFormat(format: unknown): ChartNumberFormatting {
  numberFormatConfig.set(isNumberFormat(format) ? format : DEFAULT_NUMBER_FORMAT);
  return {
    custom_formatters: CUSTOM_FORMATTERS,
    // 价格轴之外（指标 / 成交量读数）的小数点；vendor 只开放 decimal_sign。
    numeric_formatting: { decimal_sign: numberSeparators().decimal },
  };
}

declare global {
  var __siglaCreateDatafeed: (opts: DatafeedOptions) => IBasicDataFeed;
  var __siglaNumberFormatting: (format: unknown) => ChartNumberFormatting;
  var __siglaCandleBridge: { receive: (delivery: CandleBridgeDelivery) => void };
  var ReactNativeWebView: { postMessage: (message: string) => void };
}

globalThis.__siglaCreateDatafeed = createSiglaDatafeed;
globalThis.__siglaNumberFormatting = applyNumberFormat;
