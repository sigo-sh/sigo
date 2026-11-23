/**
 * FavoriteBar：壳级聚合 Perp / Spot / Outcome 各自的 local-first 收藏与 published 行情。
 */
import { useRef } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { useActiveOutcomeMarket, useOutcomeFavoriteMarkets } from "@sigla/outcome";
import { outcomeIdentityKeyOf } from "@sigla/outcome/shell";
import {
  useActiveCoin,
  useCoinFavorites,
  usePerpMarketIdentityOf,
  usePerpMarkets,
  usePerpTickerOf,
} from "@sigla/perps";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketKind,
  type TradeLocator,
} from "@sigla/shared-kernel";
import {
  useActiveSpotCoin,
  useSpotFavoriteMarkets,
  useSpotFavorites,
  useSpotTokenSymbolByIndex,
} from "@sigla/spot";
import { Button } from "@sigla/uikit/ui/button";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import { useFavoriteBarPreferences } from "./favoriteBarPreferences";
import { FavoriteMarketItem, type FavoriteMarket } from "./FavoriteMarketItem";
import { sortFavoriteMarkets } from "./sortFavoriteMarkets";
import { useFavoriteBarScroll } from "./useFavoriteBarScroll";

export interface FavoriteBarProps {
  readonly currentKind: MarketKind;
  readonly onSelectMarket: (target: TradeLocator) => void;
}

export function FavoriteBar({ currentKind, onSelectMarket }: FavoriteBarProps) {
  const { t } = useLingui();
  const mode = useFavoriteBarPreferences((state) => state.mode);
  const setMode = useFavoriteBarPreferences((state) => state.setMode);
  const currentPerpCoin = useActiveCoin();
  const currentSpotCoin = useActiveSpotCoin();
  const { markets: perpMarkets } = usePerpMarkets();
  const perpTickerOf = usePerpTickerOf(ACTIVE_MARKET_DATA_DEMAND);
  const perpFavorites = useCoinFavorites();
  const perpIdentityOf = usePerpMarketIdentityOf({
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(ACTIVE_MARKET_DATA_DEMAND),
  });
  const spotFavoriteMarkets = useSpotFavoriteMarkets(ACTIVE_MARKET_DATA_DEMAND);
  const spotFavorites = useSpotFavorites();
  // 有 outcome 收藏才拉 universe；收藏项（身份 / 进入 coin）由内核读模型对上在架市场。
  const {
    keys: outcomeFavorites,
    demand: outcomeDemand,
    entries: outcomeFavoriteEntries,
  } = useOutcomeFavoriteMarkets();
  const { market: currentOutcome } = useActiveOutcomeMarket(
    currentKind === "outcome" ? outcomeDemand : IDLE_MARKET_DATA_DEMAND,
  );
  const currentOutcomeIdentity = outcomeIdentityKeyOf(currentOutcome?.browseMarket);
  const hasFavorites =
    perpFavorites.length > 0 || spotFavorites.length > 0 || outcomeFavorites.length > 0;

  const perpByCoin = new Map(perpMarkets.map((market) => [market.coin, market]));

  const perpItems = perpFavorites.flatMap<FavoriteMarket>((coin) => {
    const market = perpByCoin.get(coin);
    if (!market) return [];
    return [
      {
        kind: "perp",
        key: coin,
        identity: perpIdentityOf(market),
        market,
        ticker: perpTickerOf(coin),
      },
    ];
  });
  const spotItems = spotFavoriteMarkets.map<FavoriteMarket>(
    ({ wsCoin, market, identity, ticker }) => ({
      kind: "spot",
      key: wsCoin,
      identity,
      market,
      ticker,
    }),
  );
  const outcomeItems = outcomeFavoriteEntries.map<FavoriteMarket>((entry) => ({
    kind: "outcome",
    key: entry.key,
    identity: entry.identity,
    coin: entry.coin,
    ticker: undefined,
  }));
  const items = sortFavoriteMarkets([...perpItems, ...spotItems, ...outcomeItems]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { canScrollLeft, canScrollRight, scrollByStep } = useFavoriteBarScroll(
    scrollRef,
    `${hasFavorites}:${mode}:${items.map((item) => `${item.kind}:${item.key}`).join("|")}`,
  );

  if (!hasFavorites) return null;

  return (
    <nav
      data-testid="favorite-bar"
      className="trade-card text-label flex h-8.5 w-full max-w-full shrink-0 items-center overflow-hidden pl-3"
    >
      <FilledStar />
      <span className="text-muted-foreground text-label pl-1.5">
        <Trans>Favorites</Trans>
      </span>
      <SegmentedToggleGroup
        type="single"
        value={mode}
        onValueChange={(value) => {
          if (value === "price" || value === "change") setMode(value);
        }}
        aria-label={t`Favorites`}
        className="ml-2.5 shrink-0"
      >
        <SegmentedToggleGroupItem
          value="price"
          data-testid="favorite-mode-price"
          aria-label={t`Price`}
          className="tabular-nums"
        >
          {"$"}
        </SegmentedToggleGroupItem>
        <SegmentedToggleGroupItem
          value="change"
          data-testid="favorite-mode-change"
          aria-label={t`24h Change`}
          className="tabular-nums"
        >
          {"%"}
        </SegmentedToggleGroupItem>
      </SegmentedToggleGroup>
      <div className="relative min-w-0 flex-1 self-stretch">
        <div
          ref={scrollRef}
          data-testid="favorite-bar-scroll"
          className="scrollbar-hide h-full overflow-x-auto"
        >
          <div className="flex h-full w-max items-center gap-1 pl-2">
            {items.map((item) => (
              <FavoriteMarketItem
                key={`${item.kind}:${item.key}`}
                item={item}
                mode={mode}
                onSelectMarket={onSelectMarket}
                isActive={
                  currentKind === item.kind &&
                  ((item.kind === "perp" && item.key === currentPerpCoin) ||
                    (item.kind === "spot" && item.identity.locator === currentSpotCoin) ||
                    (item.kind === "outcome" && item.key === currentOutcomeIdentity))
                }
              />
            ))}
          </div>
        </div>
        {canScrollLeft && (
          <Button
            variant="ghost"
            size="regular"
            iconOnly
            data-testid="favorite-scroll-left"
            aria-label={t`Scroll left`}
            onClick={() => scrollByStep("left")}
            className="from-card absolute inset-y-0 left-0 z-10 h-full w-8 rounded-none bg-gradient-to-r from-25% to-transparent"
          >
            <ChevronLeft className="size-3.5" />
          </Button>
        )}
        {canScrollRight && (
          <Button
            variant="ghost"
            size="regular"
            iconOnly
            data-testid="favorite-scroll-right"
            aria-label={t`Scroll right`}
            onClick={() => scrollByStep("right")}
            className="to-card absolute inset-y-0 right-0 z-10 h-full w-8 rounded-none bg-gradient-to-r from-transparent to-75%"
          >
            <ChevronRight className="size-3.5" />
          </Button>
        )}
      </div>
    </nav>
  );
}

function FilledStar() {
  return (
    <svg
      data-testid="favorite-bar-star"
      width="12"
      height="12"
      viewBox="0 0 14 14"
      fill="currentColor"
      // eslint-disable-next-line no-restricted-syntax -- 收藏星金黄是通用惯例、无对应语义 token（ADR-0061 Tier2 豁免）
      className="shrink-0 text-yellow-500"
      aria-hidden="true"
    >
      <path d="M7 1.5l1.732 3.508 3.872.563-2.802 2.731.662 3.857L7 10.336 3.536 12.16l.662-3.857L1.396 5.57l3.872-.563L7 1.5z" />
    </svg>
  );
}
