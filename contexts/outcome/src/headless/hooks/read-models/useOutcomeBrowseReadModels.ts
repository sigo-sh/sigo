/**
 * 浏览 / 详情 / 收藏栏的读模型 hook：自己订 universe / 收藏，壳拿算好的卡片、导航目标与收藏项，
 * 投影公式留在 application / domain（ADR-0009）；收壳已有输入的纯投影走 `/shell`。
 */
import { useState } from "react";

import type { MarketIdentity } from "@sigla/market-selector";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import {
  outcomeMarketIdentityKey,
  projectOutcomeCard,
  type OutcomeCard,
  type OutcomeIdentityKey,
} from "../../../application/browse/outcomeCard";
import { outcomeMarketIdentity } from "../../../application/browse/outcomeMarketIdentity";
import {
  findOutcomeNavigationTarget,
  outcomeNavigationTargets,
  resolveOutcomeLocator,
  type OutcomeNavigationTarget,
  type ResolvedOutcomeLocator,
} from "../../../application/browse/outcomeNavigation";
import {
  OUTCOME_PROBABILITY_WINDOWS,
  type OutcomeProbabilityWindow,
} from "../../../domain/calculators/outcomeProbabilityHistory";
import { useOutcomeFavorites } from "../../stores/outcomeFavorites";
import { useOutcomeUniverse } from "../useOutcomeUniverse";

/** 在架市场的浏览卡片（全部 slot 已结算的市场不进列表）+ universe 加载态。 */
export function useOutcomeCards(demand: MarketDataDemand): {
  readonly cards: ReadonlyArray<OutcomeCard>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<void>;
} {
  const universe = useOutcomeUniverse(demand);
  return {
    cards: universe.markets
      .map(projectOutcomeCard)
      .filter((card): card is OutcomeCard => card !== null),
    isLoading: universe.isLoading,
    isError: universe.isError,
    refetch: universe.refetch,
  };
}

/** URL slug → 目标 side（universe 就绪前 target 为 undefined）。 */
export function useOutcomeNavigationTarget(
  slug: string,
  demand: MarketDataDemand,
): {
  readonly target: OutcomeNavigationTarget | undefined;
  readonly isLoading: boolean;
  readonly isReady: boolean;
} {
  const { markets, isLoading, isReady } = useOutcomeUniverse(demand);
  return {
    target: isReady ? findOutcomeNavigationTarget(markets, slug) : undefined,
    isLoading,
    isReady,
  };
}

/**
 * outcome 定位串（OutcomeSlug / raw outcome coin）落地：universe 加载中 `resolved` / `card` 为 null；
 * 加载完查不到（或已无可展示卡片）同样为 null，由 `isLoading` 区分。
 */
export function useOutcomeLocator(
  locator: string,
  demand: MarketDataDemand,
): {
  readonly isLoading: boolean;
  readonly resolved: ResolvedOutcomeLocator | null;
  readonly card: OutcomeCard | null;
} {
  const { markets, isLoading } = useOutcomeUniverse(demand);
  const resolved = isLoading ? null : resolveOutcomeLocator(locator, markets);
  return {
    isLoading,
    resolved,
    card: resolved === null ? null : projectOutcomeCard(resolved.target.market),
  };
}

export interface OutcomeFavoriteMarket {
  readonly key: OutcomeIdentityKey;
  readonly identity: MarketIdentity;
  /** 收藏栏点击进入的 coin（市场首个 Yes coin）。 */
  readonly coin: string;
}

/**
 * 收藏栏的 outcome 收藏项：有收藏才拉 universe（`demand` 一并返回，供同栏其他 outcome 读按同一需求取数）。
 * 收藏键对不上在架市场（已下架 / 未加载）的项不出现。
 */
export function useOutcomeFavoriteMarkets(): {
  readonly keys: readonly string[];
  readonly demand: MarketDataDemand;
  readonly entries: ReadonlyArray<OutcomeFavoriteMarket>;
} {
  const keys = useOutcomeFavorites();
  const demand = keys.length > 0 ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND;
  const { markets } = useOutcomeUniverse(demand);
  const favoriteKeys = new Set(keys);
  const entries =
    keys.length === 0
      ? []
      : markets.flatMap((market): ReadonlyArray<OutcomeFavoriteMarket> => {
          const key = outcomeMarketIdentityKey(market);
          if (!favoriteKeys.has(key)) return [];
          const target = outcomeNavigationTargets(market).find(
            (item) => item.coin === market.firstYesCoin,
          );
          if (!target) return [];
          return [{ key, identity: outcomeMarketIdentity(target), coin: target.coin }];
        });
  return { keys, demand, entries };
}

/** 概率图时间窗：选中值 + 可选项（官方同序）。初值按各壳稿面给。 */
export function useOutcomeProbabilityWindow(initial: OutcomeProbabilityWindow): {
  readonly window: OutcomeProbabilityWindow;
  readonly setWindow: (window: OutcomeProbabilityWindow) => void;
  readonly windows: ReadonlyArray<OutcomeProbabilityWindow>;
} {
  const [window, setWindow] = useState<OutcomeProbabilityWindow>(initial);
  return { window, setWindow, windows: OUTCOME_PROBABILITY_WINDOWS };
}
