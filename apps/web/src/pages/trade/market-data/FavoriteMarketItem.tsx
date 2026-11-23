import type BigNumber from "bignumber.js";

import type { MarketIdentity } from "@sigla/market-selector";
import { useOutcomeHeaderStats, type OutcomeTicker } from "@sigla/outcome";
import type { PerpMarket, Ticker } from "@sigla/perps";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatRatioPercent,
  withThousands,
  type TradeLocator,
} from "@sigla/shared-kernel";
import type { SpotMarket, SpotTicker } from "@sigla/spot";
import { cn } from "@sigla/uikit";

import { formatOutcomeHeaderPrice } from "../marketHeaderFormat";
import { favoriteDisplayName } from "./sortFavoriteMarkets";

export type FavoriteMetricMode = "price" | "change";

/**
 * 收藏项：`key` = 收藏存储键（perp coin / spot wsCoin / outcome market identity key）；
 * `identity` = 各 context 的 Market Identity 投影（展示名 + 导航定位串，ADR-0180 §5）。
 */
export type FavoriteMarket =
  | {
      readonly kind: "perp";
      readonly key: string;
      readonly identity: MarketIdentity;
      readonly market: PerpMarket;
      readonly ticker: Ticker | undefined;
    }
  | {
      readonly kind: "spot";
      readonly key: string;
      readonly identity: MarketIdentity;
      readonly market: SpotMarket;
      readonly ticker: SpotTicker | undefined;
    }
  | {
      readonly kind: "outcome";
      readonly key: string;
      readonly identity: MarketIdentity;
      readonly coin: string;
      readonly ticker: OutcomeTicker | undefined;
    };

function hasValidPrice(
  ticker: Ticker | SpotTicker | undefined,
): ticker is (Ticker | SpotTicker) & { readonly midPx: BigNumber } {
  return (
    ticker !== undefined && ticker.midPx !== null && ticker.midPx.isFinite() && ticker.midPx.gt(0)
  );
}

function dailyChangeRatio(item: FavoriteMarket): BigNumber | null {
  const ratio =
    item.kind === "outcome" ? item.ticker?.dailyChange?.ratio : item.ticker?.midDailyChange?.ratio;
  return ratio?.isFinite() === true ? ratio : null;
}

function formatPrice(item: FavoriteMarket): string {
  if (item.kind === "outcome") {
    return item.ticker?.price == null ? "—" : formatOutcomeHeaderPrice(item.ticker.price);
  }
  if (!hasValidPrice(item.ticker)) return "—";
  try {
    return item.market.formatOfficialPriceFormatted(item.ticker.midPx);
  } catch {
    return "—";
  }
}

function formatPriceChange(item: FavoriteMarket): string {
  const change = dailyChangeRatio(item);
  if (change === null) return "—";

  return `${change.gt(0) ? "+" : ""}${withThousands(formatRatioPercent(change, 2))}%`;
}

function metricTone(item: FavoriteMarket): string {
  const change = dailyChangeRatio(item);
  // 无数据（"—"）才 muted；涨跌为 0 按 jojo 稿 tone(0) 用 foreground
  if (change === null) return "text-muted-foreground";
  if (change.isZero()) return "text-foreground";
  return change.gt(0) ? "text-long" : "text-short";
}

interface FavoriteMarketItemProps {
  readonly item: FavoriteMarket;
  readonly mode: FavoriteMetricMode;
  readonly isActive: boolean;
  readonly onSelectMarket: (target: TradeLocator) => void;
}

function FavoriteMarketItemContent({
  item,
  mode,
  isActive,
  onSelectMarket,
}: FavoriteMarketItemProps) {
  const metric = mode === "price" ? formatPrice(item) : formatPriceChange(item);

  return (
    // eslint-disable-next-line no-restricted-syntax -- 收藏条芯片高度随内容（py-1）。Button 最小档固定 h-6.5，会改收藏条行高；不新造尺寸
    <button
      type="button"
      onClick={() => {
        onSelectMarket({ kind: item.identity.kind, locator: item.identity.locator });
      }}
      className="group hover:bg-fill text-foreground rounded-container flex shrink-0 cursor-pointer items-center gap-1.5 px-2 py-1 transition-colors duration-200"
      aria-current={isActive ? "page" : undefined}
    >
      <span>{favoriteDisplayName(item.identity)}</span>
      <span
        className={cn("tabular-nums", metric === "—" ? "text-muted-foreground" : metricTone(item))}
      >
        {metric}
      </span>
    </button>
  );
}

function OutcomeFavoriteMarketItem({
  item,
  ...props
}: Omit<FavoriteMarketItemProps, "item"> & {
  readonly item: Extract<FavoriteMarket, { readonly kind: "outcome" }>;
}) {
  const { ticker } = useOutcomeHeaderStats(item.coin, undefined, ACTIVE_MARKET_DATA_DEMAND);
  return <FavoriteMarketItemContent {...props} item={{ ...item, ticker }} />;
}

export function FavoriteMarketItem(props: FavoriteMarketItemProps) {
  return props.item.kind === "outcome" ? (
    <OutcomeFavoriteMarketItem {...props} item={props.item} />
  ) : (
    <FavoriteMarketItemContent {...props} />
  );
}
