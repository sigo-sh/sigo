/**
 * TradePage —— `/trade` 路由 component = 派发壳（ADR-0024/0025/0026）。
 *
 * URL splat → classifyTradeLocator（kernel，ADR-0180）→ kind → UnifiedTradeSurface 按 kind 槽位化装配。
 */
import { getRouteApi } from "@tanstack/react-router";

import { classifyTradeLocator } from "@sigla/shared-kernel";

import { useTradeBotEntries } from "@/platform/bot/useTradeBotEntries";
import { DEFAULT_TRADE_COIN } from "@/platform/routing/appEntry";

import { parseTradeCoin } from "./routing/tradePairUrl";
import { UnifiedTradeSurface } from "./UnifiedTradeSurface";

const routeApi = getRouteApi("/$locale/trade/$");

export function TradePage() {
  const { _splat: splat } = routeApi.useParams();
  const coin = parseTradeCoin(splat) ?? DEFAULT_TRADE_COIN;
  const { kind } = classifyTradeLocator(coin);
  useTradeBotEntries(kind);
  return <UnifiedTradeSurface coin={coin} kind={kind} />;
}
