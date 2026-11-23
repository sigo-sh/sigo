/**
 * perp 的 Market Identity 投影（ADR-0180 §5）：展示名 = 交易头部名（HIP-3 计价 = 该 dex 抵押币符号，
 * 解析不到就只显示 base，不臆造 USDC）；logo 按 coin。
 */
import type { MarketIdentity } from "@sigla/market-selector";

import { perpHeaderName, type PerpMarket } from "../../domain/entities/PerpMarket";

export function perpMarketIdentity(
  market: PerpMarket,
  quoteSymbol: string | undefined,
): MarketIdentity {
  return {
    kind: "perp",
    locator: market.coin,
    displayName: market.headerName(quoteSymbol),
    logo: { kind: "perp", coin: market.coin },
  };
}

/** 市场尚未解析时只凭 coin：perp 名由 coin 语法即可得出（路由 coin 首帧已有）。 */
export function perpCoinIdentity(coin: string): MarketIdentity {
  return {
    kind: "perp",
    locator: coin,
    displayName: perpHeaderName(coin, undefined),
    logo: { kind: "perp", coin },
  };
}
