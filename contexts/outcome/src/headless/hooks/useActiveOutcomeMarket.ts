import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  resolveActiveOutcomeMarket,
  type ActiveOutcomeMarket,
} from "../../application/browse/activeOutcomeMarket";
import { useActiveOutcomeCoin } from "./useActiveOutcomeCoin";
import { useOutcomeUniverse } from "./useOutcomeUniverse";

export type { ActiveOutcomeMarket } from "../../application/browse/activeOutcomeMarket";

/** 当前活跃 outcome 市场；universe 加载中或 slug 无效时返回 undefined。 */
export function useActiveOutcomeMarket(demand: MarketDataDemand): {
  readonly market: ActiveOutcomeMarket | undefined;
  readonly loading: boolean;
} {
  const slug = useActiveOutcomeCoin();
  const { markets, isLoading } = useOutcomeUniverse(demand);

  if (isLoading) return { market: undefined, loading: true };
  if (!slug) return { market: undefined, loading: false };

  return { market: resolveActiveOutcomeMarket(slug, markets), loading: false };
}
