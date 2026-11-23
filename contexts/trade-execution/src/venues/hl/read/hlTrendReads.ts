import {
  ConnectorToolError,
  hlDecimal,
  ratioToPct,
  toPct,
  toUsd,
  type CommonToolErrorCode,
} from "@sigla/agent-tooling";
import { summarizePortfolioHistory } from "@sigla/portfolio/server";
import type { Address } from "@sigla/shared-kernel/server";

import { summarizeCandleWindow } from "../calculators/candleSummary";
import type { HlCandlesInput, HlCandlesOutput } from "../tools/hlCandles";
import type { HlCandleInterval, HlCandlesCard, HlPerformanceCard } from "../tools/hlCards";
import type { HlPerformanceInput, HlPerformanceOutput } from "../tools/hlPerformance";
import { resolveSpotMarket } from "./hlMarketMappers";
import { resolveCoin } from "./hlPerpMappers";
import type { HlReaders } from "./hlReaders";
import type { HlReadContext, HlToolBody } from "./HlReadService";
import { alignDown, DAY_MS, HOUR_MS, MINUTE_MS } from "./hlTime";

// `hl__get_candles` / `hl__get_portfolio_performance` 的用例（SIGLA-1824，`HlReadService` 分派进来）：K 线经 perps `/server`
// 门的 `candleSnapshot`（perp / spot 同一读，spot 用 universe name），账户表现经 portfolio `/server` 门。本层零金融算术：区间
// 摘要来自 bot domain 的 `summarizeCandleWindow` 与 portfolio 的 `summarizePortfolioHistory`，这里只挑字段、落精度。

/** 周期长度（毫秒计数，非金融值）；`1M` 按 31 天取窗口上界，多出的根由 `slice(-limit)` 截掉。 */
const CANDLE_INTERVAL_MS: Readonly<Record<HlCandleInterval, number>> = {
  "1m": MINUTE_MS,
  "3m": 3 * MINUTE_MS,
  "5m": 5 * MINUTE_MS,
  "15m": 15 * MINUTE_MS,
  "30m": 30 * MINUTE_MS,
  "1h": HOUR_MS,
  "2h": 2 * HOUR_MS,
  "4h": 4 * HOUR_MS,
  "8h": 8 * HOUR_MS,
  "12h": 12 * HOUR_MS,
  "1d": DAY_MS,
  "3d": 3 * DAY_MS,
  "1w": 7 * DAY_MS,
  "1M": 31 * DAY_MS,
};

export class HlTrendReads {
  private readonly readers: HlReaders;
  private readonly now: () => number;

  constructor(readers: HlReaders, now: () => number) {
    this.readers = readers;
    this.now = now;
  }

  /**
   * K 线：perp 按主 DEX ticker、spot 按 universe name（`@N` / `PURR/USDC`）读 `candleSnapshot`。窗口右沿对齐到
   * min(周期, 1 天) 的整数倍（同一根 K 线 / 同一天内请求体不变，可命中 colo 缓存），左沿多留一个周期再 `slice(-limit)`——
   * 3d / 1w / 1M 的开盘时刻 HL 不按 epoch 整除对齐，多取一根保证够数。
   */
  async candles(
    input: HlCandlesInput,
    context: HlReadContext,
  ): Promise<HlToolBody<HlCandlesOutput>> {
    let id: Pick<HlCandlesOutput, "marketType" | "coin" | "base" | "quote">;
    if (input.marketType === "perp") {
      const coin = resolveCoin(await this.readers.assetCtxs(), input.coin);
      if (coin === null) {
        throw new ConnectorToolError<CommonToolErrorCode>(
          "unknown_instrument",
          `${input.coin} is not a Hyperliquid main-dex perp market`,
        );
      }
      id = { marketType: "perp", coin, base: null, quote: null };
    } else {
      const market = resolveSpotMarket(await this.readers.spotMarkets(), input.coin);
      if (market === null) {
        throw new ConnectorToolError<CommonToolErrorCode>(
          "unknown_instrument",
          `${input.coin} is not a Hyperliquid spot market; pass BASE/QUOTE or the @id`,
        );
      }
      id = { marketType: "spot", coin: market.wsCoin, base: market.base, quote: market.quote };
    }
    const intervalMs = CANDLE_INTERVAL_MS[input.interval];
    const end = alignDown(this.now(), Math.min(intervalMs, DAY_MS));
    const raw = await this.readers.candles({
      coin: id.coin,
      interval: input.interval,
      startTime: end - intervalMs * input.limit,
      endTime: end,
    });
    const candles = [...raw].sort((a, b) => a.t - b.t).slice(-input.limit);
    const summary = summarizeCandleWindow(candles);
    const periodChangePct = summary?.changeRatio == null ? null : ratioToPct(summary.changeRatio);
    const periodHighPx = summary === null ? null : hlDecimal(summary.high);
    const periodLowPx = summary === null ? null : hlDecimal(summary.low);
    return {
      ...id,
      interval: input.interval,
      candles: candles.map((candle) => ({
        openTime: new Date(candle.t).toISOString(),
        open: hlDecimal(candle.o),
        high: hlDecimal(candle.h),
        low: hlDecimal(candle.l),
        close: hlDecimal(candle.c),
        volume: hlDecimal(candle.v),
        trades: candle.n,
      })),
      periodChangePct,
      periodHighPx,
      periodLowPx,
      cards: [
        {
          kind: "hl.candles",
          network: context.network,
          ...id,
          interval: input.interval,
          closes: candles.map((candle) => hlDecimal(candle.c)),
          periodChangePct,
          periodHighPx,
          periodLowPx,
        } satisfies HlCandlesCard,
      ],
    };
  }

  /** 账户表现：HL `portfolio` 的总账户区间（不含 `perp*` 子集），公式与 Portfolio 页同一份。 */
  async performance(
    input: HlPerformanceInput,
    context: HlReadContext,
    /** 读谁的表现：缺省 = 所有者自己；`hl__get_trader` 显式传别人的地址。 */
    subject: Address = context.owner,
  ): Promise<HlToolBody<HlPerformanceOutput>> {
    const history = await this.readers.portfolioHistory(subject);
    const snapshot = history.find((entry) => entry.range === input.range);
    if (snapshot === undefined) {
      throw new ConnectorToolError<CommonToolErrorCode>(
        "connector_unavailable",
        `Hyperliquid returned no ${input.range} portfolio history`,
      );
    }
    const summary = summarizePortfolioHistory(snapshot);
    const figures = {
      range: input.range,
      accountValueUsd: toUsd(summary.latestAccountValueUsdc),
      pnlUsd: toUsd(summary.pnlChangeUsdc),
      pnlChangePct: summary.pnlChangePct === undefined ? null : toPct(summary.pnlChangePct),
      maxDrawdownPct: toPct(summary.maxDrawdownPct),
      volumeUsd: toUsd(summary.volumeUsdc),
    };
    return {
      ...figures,
      accountValueChangeUsd: toUsd(summary.accountValueChangeUsdc),
      accountValueChangePct: toPct(summary.accountValueChangePct),
      cards: [
        {
          kind: "hl.performance",
          network: context.network,
          ...figures,
        } satisfies HlPerformanceCard,
      ],
    };
  }
}
