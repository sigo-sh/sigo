import type { MarketIdentity } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { outcomeMarketIdentity } from "../../../application/browse/outcomeMarketIdentity";
import { resolveOutcomeLocator } from "../../../application/browse/outcomeNavigation";
import { useActiveOutcomeCoin } from "../useActiveOutcomeCoin";
import { useOutcomeUniverse } from "../useOutcomeUniverse";

/**
 * 当前 outcome 市场的展示标识（ADR-0180 §5）；无 active slug → `null`，slug 尚未解析出市场 →
 * 只有 `locator`。
 */
export function useActiveOutcomeMarketIdentity(demand: MarketDataDemand): MarketIdentity | null {
  const slug = useActiveOutcomeCoin();
  const { markets } = useOutcomeUniverse(demand);
  if (!slug) return null;
  const resolved = resolveOutcomeLocator(slug, markets);
  return resolved === null
    ? { kind: "outcome", locator: slug, displayName: null, logo: null }
    : outcomeMarketIdentity(resolved.target);
}
