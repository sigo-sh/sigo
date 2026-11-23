/**
 * SpotChartBinding —— spot kind 的图表绑定件（ADR-0026 修订 + ADR-0085 D7）。
 *
 * 自身不渲染图表：跑 spot 的 hooks，把当前符号发布到壳局部 store，交给常驻的
 * `TradeChartHost` 画。spot 叠本账户成交 B/S 标记与可撤挂单线（无持仓线 / 快捷下单）。
 */
import type { CandleChartSymbol } from "@sigla/charting-library/datafeed";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useActiveSpotCoin,
  useActiveSpotMarket,
  useActiveSpotMarketReconciler,
  useSpotCandleFeed,
  useSpotMid,
} from "@sigla/spot";
import { encodeChartTicker } from "@sigla/widgets/tradingview";

import { usePublishTradeBinding, type TradeChartSpec } from "../tradeSurfaceStore";
import { useRememberTradeMarket } from "../useRememberTradeMarket";
import { useSpotOrderLines } from "./useSpotOrderLines";
import { useSpotTradeMarkers } from "./useSpotTradeMarkers";

export function SpotChartBinding(): null {
  useActiveSpotMarketReconciler();

  const candleFeed = useSpotCandleFeed();
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  // spot URL coin = active 定位串（`USDT/USDC` / `@1269`），activeSpotMarket 正由它解析而来。
  const activeCoin = useActiveSpotCoin();
  useRememberTradeMarket(market === undefined ? undefined : activeCoin);
  const mid = useSpotMid(market ?? null);
  const tradeMarkers = useSpotTradeMarkers(market);
  const { orderLines, onOrderLineCancel } = useSpotOrderLines(market, mid);

  // 价格轴小数位对齐官方（min 小数位上限 + 5 sig figs），随 mid 价量级定 ⇒ 同一交易对内也会变；
  // widget 从 resolver 读它并就地施加 minTick override，不重建（ADR-0085 D1）。
  const priceDecimals = market?.priceScaleDecimals(mid);
  const ticker = market ? encodeChartTicker("spot", market.hlCoin) : "";
  // 切币 / 切 kind 走 in-place setSymbol（ADR-0085）：TV 会用新 ticker 重新 resolveSymbol，
  // 故 resolver 只认当前交易对，认不出的 ticker 返回 null。
  const symbolResolver = (candidate: string): CandleChartSymbol | null =>
    market !== undefined && candidate === ticker && priceDecimals !== undefined
      ? {
          symbol: market.hlCoin,
          displayName: market.displayName,
          priceDecimals,
          marketKind: "spot",
          feed: candleFeed,
        }
      : null;

  const spec: TradeChartSpec | null = market
    ? { ticker, symbolResolver, ...tradeMarkers, orderLines, onOrderLineCancel }
    : null;

  // spot 面板自带缺市场防御（`SpotOrderBookView` 等直接返回空），故就绪度不卡市场解析——
  // 与改造前 `SpotSurface` 无 loading guard 的行为一致。
  usePublishTradeBinding("spot", "ready", spec);

  return null;
}
