// Ticker → 分享卡片 / 行情头要的原始十进制串（SIGLA-2145；SIG-159 两壳合一）。
// 派生量归 Ticker entity；比率 → 百分数的单位换算一次算好，壳不再重算。
import { ratioToPercent } from "@sigla/shared-kernel";

import type { Ticker } from "./Ticker";

export interface MarketTickerCardFields {
  readonly markPrice: string;
  readonly oraclePrice: string;
  readonly change24hPct: string | null;
  readonly volume24hUsd: string | null;
  readonly openInterestUsd: string | null;
  readonly fundingRatePct: string;
}

export function marketTickerCardFields(ticker: Ticker | undefined): MarketTickerCardFields | null {
  if (ticker === undefined) return null;
  return {
    markPrice: ticker.markPx.toFixed(),
    oraclePrice: ticker.oraclePx.toFixed(),
    change24hPct: ticker.dailyChange ? ratioToPercent(ticker.dailyChange.ratio).toFixed() : null,
    volume24hUsd: ticker.isDayNtlVlmAvailable ? ticker.dayNtlVlm.toFixed() : null,
    openInterestUsd: ticker.isOiUsdAvailable ? ticker.oiUsd.toFixed() : null,
    fundingRatePct: ratioToPercent(ticker.funding).toFixed(),
  };
}
