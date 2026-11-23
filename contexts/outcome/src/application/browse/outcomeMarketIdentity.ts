/**
 * outcome 的 Market Identity 投影（ADR-0180 §5）：定位串 = 规范 OutcomeSlug，展示名 = browse market 名
 *（question 或 standalone）。
 */
import type { MarketIdentity } from "@sigla/market-selector";

import type { OutcomeNavigationTarget } from "./outcomeNavigation";

export function outcomeMarketIdentity(target: OutcomeNavigationTarget): MarketIdentity {
  return {
    kind: "outcome",
    locator: target.slug,
    displayName: target.market.name,
    logo: { kind: "outcome" },
  };
}
