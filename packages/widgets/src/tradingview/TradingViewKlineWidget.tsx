import { useState } from "react";

import type { CandleChartSymbolResolver } from "@sigla/charting-library/datafeed";

import { useTradingViewWidget } from "./hooks/useTradingViewWidget";
import { TradingViewLoading } from "./Loading";
import type {
  CandleColors,
  ChartChromeState,
  ChartHorizontalLineRequest,
  ChartOrderLine,
  ChartOrderLineCancelPayload,
  ChartOrderLineMovePayload,
  ChartPositionLine,
  ChartQuickOrderPoint,
  ChartToolbarAnchor,
  ChartTradeMarker,
  TradingViewTheme,
} from "./types";

export interface TradingViewKlineWidgetProps {
  /** 当前符号（`<namespace>:<symbol>`，壳用 `encodeChartTicker` 编码）；变化走就地换符号，不重建。 */
  readonly ticker: string;
  /** 壳注入的符号元信息解析器（展示名 / 价格小数位 / candle feed）。 */
  readonly symbolResolver: CandleChartSymbolResolver;
  readonly theme: TradingViewTheme;
  /** K线涨/跌色（壳从配色档解析注入）；缺省时回退主题内置涨跌色。 */
  readonly candleColors?: CandleColors | undefined;
  readonly lang: string;
  readonly onChromeChange?: ((state: ChartChromeState) => void) | undefined;
  /** 当前持仓的持仓线 + 强平线（中立 shape，由所属 feature 映射注入）。 */
  readonly positionLine?: ChartPositionLine | null | undefined;
  /** 当前市场挂单线 + TP/SL 线（中立 shape，由所属 feature 映射注入）。 */
  readonly orderLines?: readonly ChartOrderLine[] | undefined;
  /** 返回 false 时 vendor 立即把手势移动的线复位到当前权威价格。 */
  readonly onOrderLineMove?:
    ((payload: ChartOrderLineMovePayload) => boolean | void | Promise<boolean | void>) | undefined;
  readonly onOrderLineCancel?:
    ((payload: ChartOrderLineCancelPayload) => void | Promise<void>) | undefined;
  /** 当前市场成交标记（中立 shape，由所属 feature 映射注入）。 */
  readonly onRequestTradeMarkers?:
    ((from: number, to: number) => Promise<readonly ChartTradeMarker[]>) | undefined;
  readonly tradeMarkersVersion?: string | number | undefined;
  /** 提供后启用 TradingView 原生价格轴 Plus Button。 */
  readonly onQuickOrderPoint?: ((point: ChartQuickOrderPoint) => void) | undefined;
  readonly quickOrderPlusEnabled?: boolean | undefined;
  readonly quickOrderSettingsTitle?: string | undefined;
  readonly onQuickOrderSettingsOpen?: ((anchor: ChartToolbarAnchor) => void) | undefined;
  readonly horizontalLineRequest?: ChartHorizontalLineRequest | null | undefined;
  readonly onHorizontalLineRequestHandled?: ((id: number) => void) | undefined;
}

export function TradingViewKlineWidget({
  ticker,
  symbolResolver,
  theme,
  candleColors,
  lang,
  onChromeChange,
  positionLine,
  orderLines,
  onOrderLineMove,
  onOrderLineCancel,
  onRequestTradeMarkers,
  tradeMarkersVersion,
  onQuickOrderPoint,
  quickOrderPlusEnabled,
  quickOrderSettingsTitle,
  onQuickOrderSettingsOpen,
  horizontalLineRequest,
  onHorizontalLineRequestHandled,
}: TradingViewKlineWidgetProps) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  const { ready } = useTradingViewWidget({
    container,
    ticker,
    symbolResolver,
    theme,
    candleColors,
    lang,
    onChromeChange,
    positionLine,
    orderLines,
    onOrderLineMove,
    onOrderLineCancel,
    onRequestTradeMarkers,
    tradeMarkersVersion,
    onQuickOrderPoint,
    quickOrderPlusEnabled,
    quickOrderSettingsTitle,
    onQuickOrderSettingsOpen,
    horizontalLineRequest,
    onHorizontalLineRequestHandled,
  });

  return (
    <div className="relative h-full w-full" data-testid="trading-view-chart">
      <div ref={setContainer} className="h-full w-full" />
      {!ready && <TradingViewLoading />}
    </div>
  );
}
