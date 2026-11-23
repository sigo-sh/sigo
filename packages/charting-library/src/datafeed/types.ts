import type { CandleFeed, MarketKind } from "@sigla/shared-kernel";

import type { LibrarySymbolInfo } from "../index";

/** 单个图表符号的 CandleFeed 与展示元信息。ticker 对 datafeed 是不透明键。 */
export interface CandleChartSymbol {
  readonly symbol: string;
  readonly displayName: string;
  readonly priceDecimals: number;
  /** 壳显式选择逐值展示；缺省时保留 native 的 pricescale 格式。 */
  readonly marketKind?: MarketKind;
  readonly feed: CandleFeed;
}

/** 自有展示元数据随 resolveSymbol 透传；不改 vendor 的市场语义字段。 */
export interface CandleLibrarySymbolInfo extends LibrarySymbolInfo {
  readonly marketKind?: CandleChartSymbol["marketKind"];
}

/** 壳注入的符号解析器；认不出的 ticker 返回 null。 */
export type CandleChartSymbolResolver = (ticker: string) => CandleChartSymbol | null;
