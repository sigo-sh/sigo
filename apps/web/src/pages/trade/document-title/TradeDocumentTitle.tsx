import { useActiveMarket, useLastPriceChange, type PerpMarket } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketKind } from "@sigla/shared-kernel";
import {
  useActiveSpotCoin,
  useActiveSpotMarket,
  useSpotTicker,
  type SpotMarket,
} from "@sigla/spot";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { buildPerpTradeSeo, buildSpotTradeTitle } from "./tradeSeo";
import { useTradeDocumentTitle } from "./useTradeDocumentTitle";

interface TradeDocumentTitleProps {
  readonly coin: string;
  readonly kind: MarketKind;
}

export function TradeDocumentTitle({ coin, kind }: TradeDocumentTitleProps) {
  const locale = useLocaleLang();

  if (kind === "outcome") return null;
  if (kind === "spot") {
    return <SpotTradeDocumentTitle coin={coin} fallbackTitle={buildSpotTradeTitle(locale, coin)} />;
  }
  return (
    <PerpTradeDocumentTitle coin={coin} fallbackTitle={buildPerpTradeSeo(locale, coin).title} />
  );
}

function PerpTradeDocumentTitle({
  coin,
  fallbackTitle,
}: {
  readonly coin: string;
  readonly fallbackTitle: string;
}) {
  const market = useActiveMarket();
  if (market?.coin !== coin) {
    return <StaticTradeDocumentTitle fallbackTitle={fallbackTitle} marketLabel={`${coin}-USDC`} />;
  }
  return <ResolvedPerpTradeDocumentTitle fallbackTitle={fallbackTitle} market={market} />;
}

function ResolvedPerpTradeDocumentTitle({
  fallbackTitle,
  market,
}: {
  readonly fallbackTitle: string;
  readonly market: PerpMarket;
}) {
  const { lastPx } = useLastPriceChange(market.coin, ACTIVE_MARKET_DATA_DEMAND);
  useTradeDocumentTitle({
    fallbackTitle,
    formattedPrice: lastPx === undefined ? undefined : market.formatOfficialPriceFormatted(lastPx),
    marketLabel: market.displayName,
  });
  return null;
}

function SpotTradeDocumentTitle({
  coin,
  fallbackTitle,
}: {
  readonly coin: string;
  readonly fallbackTitle: string;
}) {
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  // URL coin 是定位串（显示名 pair 或 `@NNN`），与 active 定位串比，不与非唯一的 displayName 比。
  const activeCoin = useActiveSpotCoin();
  if (market === undefined || activeCoin !== coin) {
    return <StaticTradeDocumentTitle fallbackTitle={fallbackTitle} marketLabel={coin} />;
  }
  return <ResolvedSpotTradeDocumentTitle fallbackTitle={fallbackTitle} market={market} />;
}

function ResolvedSpotTradeDocumentTitle({
  fallbackTitle,
  market,
}: {
  readonly fallbackTitle: string;
  readonly market: SpotMarket;
}) {
  const midPx = useSpotTicker(market, ACTIVE_MARKET_DATA_DEMAND)?.midPx ?? null;
  useTradeDocumentTitle({
    fallbackTitle,
    formattedPrice: midPx === null ? undefined : market.formatOfficialPriceFormatted(midPx),
    marketLabel: market.displayName,
  });
  return null;
}

function StaticTradeDocumentTitle({
  fallbackTitle,
  marketLabel,
}: {
  readonly fallbackTitle: string;
  readonly marketLabel: string;
}) {
  useTradeDocumentTitle({ fallbackTitle, formattedPrice: undefined, marketLabel });
  return null;
}
