import type { PredictionEvent } from "@sigla/prediction";
import { formatEndDate } from "@sigla/prediction/shell";
import { formatPercent, withThousands } from "@sigla/shared-kernel";

const SERIES_HINTS: readonly (readonly [RegExp, string])[] = [
  [/bitcoin|btc/i, "Bitcoin"],
  [/ethereum|eth/i, "Ethereum"],
  [/solana|sol/i, "Solana"],
  [/hyperliquid|hype/i, "Hyperliquid"],
  [/xrp/i, "XRP"],
  [/dogecoin|doge/i, "Dogecoin"],
  [/\bfed\b|rate/i, "Fed Rates"],
  [/inflation|cpi/i, "Inflation"],
  [/recession/i, "Recession"],
  [/gold|oil/i, "Commodities"],
  [/election|nominee/i, "Elections"],
  [/ceasefire|summit|treaty/i, "World Events"],
  [/tariff|trade deal/i, "Trade"],
  [/album|song|stream/i, "Music"],
  [/movie|blockbuster|gross/i, "Movies"],
  [/award|genre/i, "Awards"],
  [/league|championship|record/i, "Season Futures"],
  [/ai|model|lab/i, "AI"],
  [/etf|ipo/i, "Listings"],
];

export function searchSeriesLabel(event: PredictionEvent, fallback: string): string {
  const hit = SERIES_HINTS.find(([pattern]) => pattern.test(event.title));
  return hit?.[1] ?? fallback;
}

export function formatSearchCommentCount(count: number): string {
  // 评论数是无量纲计数，紧凑档走 `formatPercent`（无量纲出口，HALF_UP、单位由 callsite 定——ADR-0132 决策 5）。
  if (count >= 1_000_000) return `${withThousands(formatPercent(count / 1_000_000, 1))}M`;
  if (count >= 1_000) return `${withThousands(formatPercent(count / 1_000, 1))}k`;
  return String(count);
}

export function formatSearchEndDate(event: PredictionEvent, locale: string): string | null {
  return formatEndDate(event.endDateIso, locale);
}
