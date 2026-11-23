// chart 屏对「市场」的最小需求面（SIGLA-597）。
// perps / spot 两个 context 的实体各自适配成这一份，图表本体与盘口 / 成交等纯呈现件只吃它，
// 不再逐个组件收 `PerpMarket`。跨 context 仍只走各自包根，适配发生在壳内容器里。
import type { PerpMarket } from "@sigla/perps";
import type { Numeric } from "@sigla/shared-kernel";
import type { SpotMarket } from "@sigla/spot";

/** 市场类型判别符；与 drawing storage 的 `ChartDrawingMarketKind` 同一套字面量。 */
export type ChartMarketKind = "perp" | "spot";

export interface ChartMarketView {
  readonly kind: ChartMarketKind;
  /** HL WS / candleSnapshot 用 coin：perp = `coin`，spot = `wsCoin`（`@107` / `PURR/USDC`）。 */
  readonly hlCoin: string;
  /** 头部与无障碍标签用的显示名（`BTC-USD` / `HYPE/USDC`）。 */
  readonly displayName: string;
  /** 数量列表头的计价基准资产名。 */
  readonly baseLabel: string;
  readonly szDecimals: number;
  readonly formatOfficialPriceFormatted: (value: Numeric) => string;
  readonly formatSizeForDisplay: (value: Numeric) => string;
  /** 绑定参考价、只算一次展示精度的价格格式化器（整列 / 整根 bar 共用一份精度）。 */
  readonly createOfficialPriceFormatterForDisplay: (
    referencePrice: Numeric | null | undefined,
  ) => (value: Numeric) => string;
}

export function perpChartMarketView(market: PerpMarket): ChartMarketView {
  return {
    kind: "perp",
    hlCoin: market.coin,
    displayName: market.displayName,
    baseLabel: market.baseSymbol,
    szDecimals: market.szDecimals,
    formatOfficialPriceFormatted: (value) => market.formatOfficialPriceFormatted(value),
    formatSizeForDisplay: (value) => market.formatSizeFormatted(value),
    createOfficialPriceFormatterForDisplay: (referencePrice) =>
      market.createOfficialPriceFormatterForDisplay(referencePrice),
  };
}

export function spotChartMarketView(market: SpotMarket): ChartMarketView {
  return {
    kind: "spot",
    hlCoin: market.wsCoin,
    displayName: market.displayName,
    baseLabel: market.baseDisplayName,
    szDecimals: market.szDecimals,
    formatOfficialPriceFormatted: (value) => market.formatOfficialPriceFormatted(value),
    formatSizeForDisplay: (value) => market.formatSizeFormatted(value),
    // spot 无「持仓价格列」概念，等价件是按参考价补齐精度的展示格式化；逐值绑定同一参考价。
    createOfficialPriceFormatterForDisplay: (referencePrice) => (value) =>
      market.formatOfficialPriceFormattedForDisplay(value, referencePrice),
  };
}
