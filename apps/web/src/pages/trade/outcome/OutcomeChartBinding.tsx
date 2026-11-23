/**
 * OutcomeChartBinding —— outcome kind 的图表绑定件（ADR-0026 修订 + ADR-0085 D7）。
 *
 * 自身不渲染图表：跑 outcome 的 hooks，把当前符号发布到壳局部 store，交给常驻的
 * `TradeChartHost` 画。outcome 无图表叠加层、无快捷下单，故只发符号。
 */
import type { CandleChartSymbol } from "@sigla/charting-library/datafeed";
import { useActiveOutcomeMarket, useOutcomeCandleFeed, useOutcomeMid } from "@sigla/outcome";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { encodeChartTicker } from "@sigla/widgets/tradingview";

import {
  usePublishTradeBinding,
  type TradeChartSpec,
  type TradeSurfaceStatus,
} from "../tradeSurfaceStore";
import { useRememberTradeMarket } from "../useRememberTradeMarket";

export function OutcomeChartBinding(): null {
  const candleFeed = useOutcomeCandleFeed();
  const { market, loading } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const mid = useOutcomeMid(market?.coin ?? null);
  // 记规范 slug：大小写变体由 OutcomeSlugResolution replace 成规范形后才与 URL 对齐落盘。
  useRememberTradeMarket(market?.slug);

  const priceDecimals = market?.outcomeMarket.priceScaleDecimals(mid);
  const ticker = market ? encodeChartTicker("outcome", market.coin) : "";
  const displayName = market ? `${market.slot.name} ${market.sideLabel}` : "";
  // 切币 / 切 kind 走 in-place setSymbol（ADR-0085）：TV 会用新 ticker 重新 resolveSymbol，
  // 故 resolver 只认当前 outcome，认不出的 ticker 返回 null。
  const symbolResolver = (candidate: string): CandleChartSymbol | null =>
    market && candidate === ticker && priceDecimals !== undefined
      ? {
          symbol: market.coin,
          displayName,
          priceDecimals,
          marketKind: "outcome",
          feed: candleFeed,
        }
      : null;

  const spec: TradeChartSpec | null = market ? { ticker, symbolResolver } : null;
  const status: TradeSurfaceStatus = loading ? "loading" : market ? "ready" : "empty";

  usePublishTradeBinding("outcome", status, spec);

  return null;
}
