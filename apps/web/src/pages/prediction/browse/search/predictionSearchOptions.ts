import { useLingui } from "@lingui/react/macro";
import {
  BarChart3,
  Bitcoin,
  Clock3,
  Droplets,
  Flame,
  Globe2,
  Percent,
  Plus,
  Shield,
  Star,
  Sun,
  TerminalSquare,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

import type { PredictionSearchSort, PredictionSearchStatus } from "@sigla/prediction";
import type { PredictionCategoryKey } from "@sigla/prediction/shell";

import type { PredictionTypeKey } from "../predictionSearch";

export interface PredictionSearchSortOption {
  readonly key: PredictionSearchSort;
  readonly icon: LucideIcon;
}

export const PREDICTION_SEARCH_SORT_OPTIONS: readonly PredictionSearchSortOption[] = [
  { key: "trend", icon: TrendingUp },
  { key: "liq", icon: Droplets },
  { key: "vol", icon: BarChart3 },
  { key: "new", icon: Plus },
  { key: "end", icon: Clock3 },
  { key: "comp", icon: Percent },
];

export interface PredictionSearchTopicOption {
  readonly key: string;
  readonly category: PredictionCategoryKey;
  readonly type?: PredictionTypeKey;
  readonly icon: LucideIcon;
  readonly hint?: "up/down";
}

export const PREDICTION_SEARCH_TOPIC_OPTIONS: readonly PredictionSearchTopicOption[] = [
  { key: "live-crypto", category: "crypto", type: "up-or-down", icon: Flame, hint: "up/down" },
  { key: "geopolitics", category: "geopolitics", icon: Globe2 },
  { key: "economics", category: "economics", icon: Percent },
  { key: "crypto", category: "crypto", icon: Bitcoin },
  { key: "sports", category: "sports", icon: Shield },
  { key: "culture", category: "culture", icon: Star },
  { key: "tech", category: "tech", icon: TerminalSquare },
  { key: "weather", category: "weather", icon: Sun },
];

export function usePredictionSearchLabels(): {
  readonly browse: string;
  readonly topics: string;
  readonly sortBy: string;
  readonly eventStatus: string;
  readonly clearFilters: string;
  readonly searchPredictions: string;
  readonly searchEvents: string;
  readonly noMarketsMatch: string;
  readonly seeAllResults: string;
  readonly noSearchResults: string;
  readonly sort: Record<PredictionSearchSort, string>;
  readonly status: Record<PredictionSearchStatus, string>;
  readonly topic: Record<string, string>;
} {
  const { t } = useLingui();
  return {
    browse: t`Browse`,
    topics: t`Topics`,
    sortBy: t`Sort by`,
    eventStatus: t`Event Status`,
    clearFilters: t`Clear filters`,
    searchPredictions: t`Search predictions`,
    searchEvents: t`Search events…`,
    noMarketsMatch: t`No markets match these filters`,
    seeAllResults: t`See all results`,
    noSearchResults: t`No markets match`,
    sort: {
      trend: t`Trending`,
      liq: t`Liquidity`,
      vol: t`Volume`,
      new: t`Newest`,
      end: t`Ending Soon`,
      comp: t`Competitive`,
    },
    status: {
      active: t`Active`,
      resolved: t`Resolved`,
      all: t`All`,
    },
    topic: {
      "live-crypto": t`Live Crypto`,
      geopolitics: t`Geopolitics`,
      economics: t`Economics`,
      crypto: t`Crypto`,
      sports: t`Sports`,
      culture: t`Pop Culture`,
      tech: t`Tech`,
      weather: t`Weather`,
    },
  };
}
