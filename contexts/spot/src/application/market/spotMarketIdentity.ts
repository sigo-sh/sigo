/**
 * spot 的 Market Identity 投影（ADR-0180 §5）：定位串 = 规范 Spot Market Locator（ADR-0167），
 * 展示名 = 显示名 pair，logo 按 base token。
 */
import type { MarketIdentity } from "@sigla/market-selector";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import { spotMarketLocator } from "./spotMarketLocator";

export function spotMarketIdentity(
  market: SpotMarket,
  markets: ReadonlyArray<SpotMarket>,
): MarketIdentity {
  return {
    kind: "spot",
    locator: spotMarketLocator(market, markets),
    displayName: market.displayName,
    logo: { kind: "spot", symbol: market.baseDisplayName, tokenId: market.tokenId },
  };
}
