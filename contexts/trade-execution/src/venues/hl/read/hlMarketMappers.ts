import { hlDecimal, passesSymbolWhitelist, ratioToPct, toUsd } from "@sigla/agent-tooling";
import {
  hourlyFundingRate,
  periodFundingRate,
  type MarketFundingRateStats,
  type Ticker,
} from "@sigla/perps/server";
import type { SpotMarketSnapshot, SpotTicker } from "@sigla/spot/server";

import type { HlCardMarket } from "../tools/hlCards";
import type { HlMarketSort, HlPerpMarketRow, HlSpotMarketRow } from "../tools/hlMarkets";

// `hl__get_markets` / `hl__get_market` 的实体 → 输出行映射（`HlReadService` 的纯函数部分）。只挑字段、落精度、排序与
// 匹配；派生值全来自 perps / spot 的 domain 公式（`Ticker` / `SpotTicker`，与 App 同一份）。

/** HL 主 DEX 每小时结算 funding（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding）。 */
const MAIN_DEX_FUNDING_INTERVAL_HOURS = 1;
const SPOT_PREFERRED_QUOTE = "USDC";

/** 有当帧行情的 spot pair（ctxs 里找不到同名 coin 的不进任何输出）。 */
export type PricedSpotMarket = SpotMarketSnapshot & { readonly ticker: SpotTicker };

export function isPricedSpotMarket(market: SpotMarketSnapshot): market is PricedSpotMarket {
  return market.ticker !== null;
}

/** HL 主 DEX funding 小时费率与年化（Funding Comparison 页同一条换算路径）。 */
function fundingAprRatio(hourlyRate: Parameters<typeof hourlyFundingRate>[0]) {
  return periodFundingRate(hourlyFundingRate(hourlyRate, MAIN_DEX_FUNDING_INTERVAL_HOURS), "year");
}

export function perpMarketRow(ticker: Ticker): HlPerpMarketRow {
  const change = ticker.dailyChange;
  return {
    marketType: "perp",
    coin: ticker.coin,
    markPx: hlDecimal(ticker.markPx),
    oraclePx: hlDecimal(ticker.oraclePx),
    midPx: ticker.midPx === null ? null : hlDecimal(ticker.midPx),
    prevDayPx: hlDecimal(ticker.prevDayPx),
    change24hPct: change === null ? null : ratioToPct(change.ratio),
    volume24hUsd: toUsd(ticker.dayNtlVlm),
    openInterest: hlDecimal(ticker.openInterest),
    openInterestUsd: toUsd(ticker.oiUsd),
    fundingHourlyPct: ratioToPct(
      hourlyFundingRate(ticker.funding, MAIN_DEX_FUNDING_INTERVAL_HOURS),
    ),
    fundingAprPct: ratioToPct(fundingAprRatio(ticker.funding)),
    premiumPct: ticker.premium === null ? null : ratioToPct(ticker.premium),
  };
}

export function spotMarketRow(market: PricedSpotMarket): HlSpotMarketRow {
  const { ticker } = market;
  const change = ticker.dailyChange;
  return {
    marketType: "spot",
    coin: market.wsCoin,
    base: market.base,
    quote: market.quote,
    markPx: hlDecimal(ticker.markPx),
    midPx: ticker.midPx === null ? null : hlDecimal(ticker.midPx),
    prevDayPx: hlDecimal(ticker.prevDayPx),
    change24hPct: change === null ? null : ratioToPct(change.ratio),
    volume24h: hlDecimal(ticker.dayNtlVlm),
    circulatingSupply: hlDecimal(ticker.circulatingSupply),
    marketCap: toUsd(ticker.marketCap),
  };
}

/**
 * 行 → 卡片里的市场条目。spot 的 base / quote 只在过 (b) 白名单时带上（过不了的由外壳构建器在 body 里降 (c)；卡片不显示
 * 被包装的文本，壳退回显示 coin）。
 */
export function cardMarketOf(row: HlPerpMarketRow | HlSpotMarketRow): HlCardMarket {
  const symbols =
    row.marketType === "spot" && passesSymbolWhitelist(row.base) && passesSymbolWhitelist(row.quote)
      ? { base: row.base, quote: row.quote }
      : { base: null, quote: null };
  return { coin: row.coin, ...symbols, markPx: row.markPx, change24hPct: row.change24hPct };
}

export function fundingWindow(stats: MarketFundingRateStats | null) {
  if (stats === null) return null;
  return {
    samples: stats.count,
    averageHourlyPct: ratioToPct(stats.averageRate),
    averageAprPct: ratioToPct(fundingAprRatio(stats.averageRate)),
    minHourlyPct: ratioToPct(stats.minRate),
    maxHourlyPct: ratioToPct(stats.maxRate),
    cumulativePct: ratioToPct(stats.cumulativeRate),
  };
}

/** 排名：成交额 / OI 名义价值降序；涨跌榜按 24h 涨跌（不可算的不进榜）。0 成交额的（含已下架）不进任何榜。 */
export function rankPerpTickers(tickers: ReadonlyArray<Ticker>, sortBy: HlMarketSort): Ticker[] {
  const live = tickers.filter((ticker) => ticker.dayNtlVlm.gt(0));
  switch (sortBy) {
    case "volume":
      return live.sort((a, b) => b.dayNtlVlm.comparedTo(a.dayNtlVlm) ?? 0);
    case "openInterest":
      return live.sort((a, b) => b.oiUsd.comparedTo(a.oiUsd) ?? 0);
    case "gainers":
    case "losers":
      return byDailyChange(live, sortBy, (ticker) => ticker.dailyChange);
  }
}

/** spot 排名同 perp 口径（成交额按各自 quote 计；`openInterest` 不适用，调用方先拒）。 */
export function rankSpotMarkets(
  markets: ReadonlyArray<PricedSpotMarket>,
  sortBy: Exclude<HlMarketSort, "openInterest">,
): PricedSpotMarket[] {
  const live = markets.filter((market) => market.ticker.dayNtlVlm.gt(0));
  switch (sortBy) {
    case "volume":
      return live.sort((a, b) => b.ticker.dayNtlVlm.comparedTo(a.ticker.dayNtlVlm) ?? 0);
    case "gainers":
    case "losers":
      return byDailyChange(live, sortBy, (market) => market.ticker.dailyChange);
  }
}

function byDailyChange<T>(
  items: ReadonlyArray<T>,
  sortBy: "gainers" | "losers",
  changeOf: (item: T) => { readonly ratio: Ticker["markPx"] } | null,
): T[] {
  const ranked = items.flatMap((item) => {
    const change = changeOf(item);
    return change === null ? [] : [{ item, ratio: change.ratio }];
  });
  ranked.sort((a, b) =>
    sortBy === "gainers" ? (b.ratio.comparedTo(a.ratio) ?? 0) : (a.ratio.comparedTo(b.ratio) ?? 0),
  );
  return ranked.map(({ item }) => item);
}

/**
 * 模型给的 spot 标识 → pair：universe name（`@107` / `PURR/USDC`）精确匹配优先；`BASE/QUOTE` 按 token 名匹配；单个 token 名
 * 匹配 base，多个 quote 时取 USDC pair，仍不唯一 → null（不猜）。token 名先精确、再不区分大小写唯一匹配（同 perp coin）。
 */
export function resolveSpotMarket(
  markets: ReadonlyArray<SpotMarketSnapshot>,
  requested: string,
): SpotMarketSnapshot | null {
  const wanted = requested.trim();
  const byId = markets.find((market) => market.wsCoin === wanted);
  if (byId !== undefined) return byId;
  const parts = wanted.split("/");
  if (parts.length === 2) {
    const [base, quote] = parts as [string, string];
    return unique(markets, (market, same) => same(market.base, base) && same(market.quote, quote));
  }
  if (parts.length !== 1) return null;
  const exact = markets.filter((market) => market.base === wanted);
  const candidates =
    exact.length > 0
      ? exact
      : markets.filter((market) => market.base.toLowerCase() === wanted.toLowerCase());
  if (candidates.length === 1) return candidates[0]!;
  const preferred = candidates.filter((market) => market.quote === SPOT_PREFERRED_QUOTE);
  return preferred.length === 1 ? preferred[0]! : null;
}

function unique(
  markets: ReadonlyArray<SpotMarketSnapshot>,
  matches: (market: SpotMarketSnapshot, same: (a: string, b: string) => boolean) => boolean,
): SpotMarketSnapshot | null {
  const exact = markets.filter((market) => matches(market, (a, b) => a === b));
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const loose = markets.filter((market) =>
    matches(market, (a, b) => a.toLowerCase() === b.toLowerCase()),
  );
  return loose.length === 1 ? loose[0]! : null;
}
