/**
 * TradingView Candle Datafeed —— 把 shared-kernel 的 `CandleFeed`（candle 历史 + 订阅）
 * 包装成 `IBasicDataFeed`。
 *
 * **多符号**（ADR-0085）：一个 datafeed 实例服务任意多个符号——widget 常驻、切币走
 * `setSymbol`，故取数 / 订阅一律认 `symbolInfo.ticker`，绝不闭包绑定构造期的某个 coin。
 * 符号元信息由壳注入的 `symbolResolver` 现场解析（本包不认识 perp/spot/outcome，ADR-0112）——
 * **ticker 对本包是不透明键**：连「哪个 feed、feed 里叫什么」都由 resolver 给，本包不解析其语法。
 *
 * - onReady：声明 HL 支持的完整 14 档 resolution
 * - searchSymbols：返回 []（不开符号搜索）
 * - resolveSymbol：按传入 symbolName 走 resolver 合成 LibrarySymbolInfo
 * - getBars：chunked snapshot（≤ 5000 bars / 段）
 * - subscribeBars：HL `candle` WS；onTick 收到的是「当前活跃 bar 的最新快照」
 * - unsubscribeBars：调对应 Unsubscribe
 *
 * 不做：历史合并精修 / countBack 严格命中（HL 接受 startTime/endTime，bars 数量由窗口决定）。
 */
import type { Candle, CandleInterval } from "@sigla/shared-kernel";

import type {
  Bar,
  DatafeedConfiguration,
  HistoryCallback,
  IBasicDataFeed,
  LibrarySymbolInfo,
  Mark,
  PeriodParams,
  ResolutionString,
  SubscribeBarsCallback,
} from "../index";
import { appendTrailingFlatBar } from "./appendTrailingFlatBar";
import { getBrowserTimezone } from "./browserTimezone";
import { fetchChunkedHistory } from "./chunkedHistory";
import { toPriceScale } from "./priceScale";
import { TV_SUPPORTED_RESOLUTIONS, tvResolutionToHlInterval } from "./tvResolution";
import type {
  CandleChartSymbol,
  CandleChartSymbolResolver,
  CandleLibrarySymbolInfo,
} from "./types";

export interface CreateCandleDatafeedArgs {
  /** 壳注入的符号解析器（从 ref 读最新，故 datafeed 无需重建）。 */
  readonly symbolResolver: CandleChartSymbolResolver;
  /** 首屏实际补线时通知显示桥接；不回传 vendor 的金融数值。 */
  readonly onTrailingBar?: (timeMs: number, interval: CandleInterval) => void;
  /** 壳已映射为 vendor Mark 的数据源；提供则开启 marks 通道。 */
  readonly marksProvider?: (
    ticker: string,
    from: number,
    to: number,
    resolution: ResolutionString,
  ) => Promise<readonly Mark[]>;
}

const SUPPORTED_RESOLUTIONS = [...TV_SUPPORTED_RESOLUTIONS] as ResolutionString[];

function buildConfig(supportsMarks: boolean): DatafeedConfiguration {
  return {
    supported_resolutions: SUPPORTED_RESOLUTIONS,
    exchanges: [],
    symbols_types: [],
    supports_marks: supportsMarks,
    supports_time: false,
    supports_timescale_marks: false,
  };
}

function candleToBar(c: { t: number; o: string; c: string; h: string; l: string; v: string }): Bar {
  return {
    time: c.t,
    open: Number(c.o),
    high: Number(c.h),
    low: Number(c.l),
    close: Number(c.c),
    volume: Number(c.v),
  };
}

function buildSymbolInfo(ticker: string, spec: CandleChartSymbol): CandleLibrarySymbolInfo {
  // `pricescale` 控制价格轴网格，与撮合无关；priceDecimals 由壳按市场配置与参考价算好。
  // 逐值文字精度由 formatter 读取壳显式给出的 marketKind 决定，不能反推 ticker 语法。
  // ⚠️ 与就地更新用的 `buildMinTickOverride` 共用 `toPriceScale`——两者算出不同值就是价格轴错位。
  const label = spec.displayName;
  const info: CandleLibrarySymbolInfo = {
    name: label,
    ticker,
    description: label,
    type: "crypto",
    session: "24x7",
    exchange: "Sigla",
    listed_exchange: "Sigla",
    timezone: getBrowserTimezone(),
    format: "price",
    pricescale: toPriceScale(spec.priceDecimals),
    minmov: 1,
    has_intraday: true,
    has_daily: true,
    has_weekly_and_monthly: true,
    supported_resolutions: SUPPORTED_RESOLUTIONS,
    // VolumeFormatter 仍由 vendor 负责 compact suffix；这里仅对齐官方的基础小数精度。
    volume_precision: 2,
    data_status: "streaming",
    ...(spec.marketKind === undefined ? {} : { marketKind: spec.marketKind }),
  };
  return info;
}

/** TV 未显式给 ticker 时按文档退回 name（`LibrarySymbolInfo.ticker` 是可选字段）。 */
function tickerOf(symbolInfo: LibrarySymbolInfo): string {
  return symbolInfo.ticker ?? symbolInfo.name;
}

export function createCandleDatafeed(args: CreateCandleDatafeedArgs): IBasicDataFeed {
  const { symbolResolver, marksProvider } = args;
  const subs = new Map<string, () => void>();
  const config = buildConfig(Boolean(marksProvider));

  return {
    onReady(callback) {
      setTimeout(() => {
        callback(config);
      }, 0);
    },

    getMarks(symbolInfo, from, to, onDataCallback, resolution) {
      void (async () => {
        let marks: readonly Mark[] = [];
        try {
          marks = (await marksProvider?.(tickerOf(symbolInfo), from, to, resolution)) ?? [];
        } catch (error) {
          // getMarks 没有 error callback；失败也必须结束本次请求。
          console.error("[tradingview] getMarks failed", {
            ticker: tickerOf(symbolInfo),
            from,
            to,
            resolution,
            error,
          });
        }
        try {
          onDataCallback([...marks]);
        } catch (error) {
          // vendor callback 自身失败不能再调用第二次。
          console.error("[tradingview] getMarks callback failed", {
            ticker: tickerOf(symbolInfo),
            from,
            to,
            resolution,
            error,
          });
        }
      })();
    },

    searchSymbols(_userInput, _exchange, _symbolType, onResult) {
      onResult([]);
    },

    resolveSymbol(symbolName, onResolve, onError) {
      try {
        const spec = symbolResolver(symbolName);
        if (!spec) {
          onError(`unknown symbol: ${symbolName}`);
          return;
        }
        const symbolInfo = buildSymbolInfo(symbolName, spec);
        setTimeout(() => {
          onResolve(symbolInfo);
        }, 0);
      } catch (e) {
        onError(e instanceof Error ? e.message : "resolveSymbol failed");
      }
    },

    getBars(
      symbolInfo: LibrarySymbolInfo,
      resolution: ResolutionString,
      periodParams: PeriodParams,
      onResult: HistoryCallback,
      onError: (reason: string) => void,
    ) {
      void (async () => {
        try {
          const spec = symbolResolver(tickerOf(symbolInfo));
          if (!spec) {
            onError(`unknown symbol: ${tickerOf(symbolInfo)}`);
            return;
          }
          const interval = tvResolutionToHlInterval(resolution);
          const startMs = periodParams.from * 1000;
          const endMs = periodParams.to * 1000;
          const candles = await fetchChunkedHistory({
            feed: spec.feed,
            coin: spec.symbol,
            interval,
            startMs,
            endMs,
          });
          if (candles.length === 0) {
            onResult([], { noData: true });
            return;
          }
          const bars = candles.map(candleToBar);
          const displayBars = periodParams.firstDataRequest
            ? appendTrailingFlatBar(bars, endMs, interval)
            : bars;
          const trailingBar = displayBars.at(-1);
          if (displayBars !== bars && trailingBar) args.onTrailingBar?.(trailingBar.time, interval);
          onResult(displayBars, { noData: false });
        } catch (e) {
          onError(e instanceof Error ? e.message : "getBars failed");
        }
      })();
    },

    subscribeBars(
      symbolInfo: LibrarySymbolInfo,
      resolution: ResolutionString,
      onTick: SubscribeBarsCallback,
      listenerGuid: string,
    ) {
      try {
        const spec = symbolResolver(tickerOf(symbolInfo));
        if (!spec) {
          console.error("[tradingview] subscribeBars: unknown symbol", tickerOf(symbolInfo));
          return;
        }
        const interval = tvResolutionToHlInterval(resolution);
        const unsub = spec.feed.subscribeCandles(spec.symbol, interval, (candle: Candle) => {
          onTick(candleToBar(candle));
        });
        subs.set(listenerGuid, unsub);
      } catch (e) {
        console.error("[tradingview] subscribeBars failed", e);
      }
    },

    unsubscribeBars(listenerGuid: string) {
      const unsub = subs.get(listenerGuid);
      if (unsub) {
        unsub();
        subs.delete(listenerGuid);
      }
    },
  };
}
