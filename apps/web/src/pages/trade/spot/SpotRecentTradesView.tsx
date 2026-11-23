import type { JSX } from "react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useActiveSpotCoin,
  useActiveSpotMarket,
  useSpotOrderBookPriceFormatterState,
  useSpotRecentTrades,
} from "@sigla/spot";
import { RecentTradesList } from "@sigla/widgets";

import { platformRuntime } from "@/boot/platformRuntime";
import { useRecentTradeTraderLinks } from "@/platform/routing/useOpenTrader";

import { toOrderBookMarketConfig } from "../orderBookMarketConfig";
import { toWidgetSpotTrades } from "./toWidgetSpotTrades";

export function SpotRecentTradesView(): JSX.Element {
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  const activeCoin = useActiveSpotCoin();
  const recentTrades = useSpotRecentTrades(market?.wsCoin ?? "", ACTIVE_MARKET_DATA_DEMAND);
  const priceFormatting = useSpotOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND);
  const isTradesPrecisionPending =
    recentTrades.status === "ready" && !priceFormatting.isReferencePriceReady;
  const traderLinks = useRecentTradeTraderLinks();
  const [baseCoin = "", quoteCoin = "USDC"] = activeCoin.split("/");

  return (
    <RecentTradesList
      market={toOrderBookMarketConfig(
        market,
        {
          baseCoin: market?.baseDisplayName ?? baseCoin,
          quoteCoin: market?.quoteDisplayName ?? quoteCoin,
        },
        priceFormatting.formatPrice,
      )}
      trades={isTradesPrecisionPending ? [] : toWidgetSpotTrades(recentTrades)}
      status={isTradesPrecisionPending ? "loading" : recentTrades.status}
      onRetry={recentTrades.retry}
      getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
      traderLinks={traderLinks}
    />
  );
}
