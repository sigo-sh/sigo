/**
 * 主 DEX 一个 perp 的下单元数据 + 当帧价格（服务端一次性读，bot 写管线报价用，SIGLA-1832）。数值保留 HL wire 原串。
 * 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perpetuals-asset-contexts-includes-mark-price-current-funding-open-interest-etc
 */
export interface PerpOrderMarket {
  readonly coin: string;
  /** HL wire asset id（主 DEX = universe 下标）。 */
  readonly assetIndex: number;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly isDelisted: boolean;
  readonly markPx: string;
  readonly midPx: string | null;
}
