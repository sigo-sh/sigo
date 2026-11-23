import type { ChartTradeMarker } from "@sigla/widgets/tradingview";

/** perps / spot 的聚合成交读模型，壳只装配 tooltip。 */
export interface ChartTradeMarkerFill {
  readonly key: string;
  readonly side: "buy" | "sell";
  readonly timestamp: number;
  readonly directionLabel: string;
  readonly rawSize: string;
  readonly rawPrice: string;
}

export function toChartTradeMarkers(
  fills: readonly ChartTradeMarkerFill[],
  formatText: (dir: string, size: string, price: string) => string,
): ChartTradeMarker[] {
  return fills.map((fill) => ({
    id: fill.key,
    time: Math.floor(fill.timestamp / 1000),
    side: fill.side,
    text: formatText(fill.directionLabel, fill.rawSize, fill.rawPrice),
  }));
}
