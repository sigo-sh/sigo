/**
 * useTradeUrlSync —— 统一交易页 URL↔store 双向 adapter（ADR-0026）。
 *
 * 取代原 useTradePairUrlSync（perps）+ useSpotPairUrlSync（spot）。
 * 按 `kind` 驱动对应 store（入向）；出向同时订阅两端 store，跨类型切币也触发导航。
 * store 是 canonical 真值，URL 是它的 web 投影（ADR-0018）。
 */
import { useEffect, useRef } from "react";
import { getRouteApi } from "@tanstack/react-router";

import { useActiveOutcomeCoinSubscription } from "@sigla/outcome";
import { useActivePerpMarketSubscription } from "@sigla/perps";
import { classifyTradeLocator, type MarketKind, type TradeLocator } from "@sigla/shared-kernel";
import { useActiveSpotMarketSubscription } from "@sigla/spot";

import { DEFAULT_TRADE_COIN } from "@/platform/routing/appEntry";
import { useNavigate } from "@/platform/routing/useNavigate";

import { useSelectTradeMarket, useWriteTradeLocator } from "../useSelectTradeMarket";
import { buildTradeUrl, parseTradeCoin } from "./tradePairUrl";

const routeApi = getRouteApi("/$locale/trade/$");

export function useTradeUrlSync(kind: MarketKind): (target: TradeLocator) => void {
  const { _splat: splat } = routeApi.useParams();
  const navigate = useNavigate();

  // 出向订阅读「最新」URL 用 ref 桥接（原因见 useTradePairUrlSync 注释）。
  const splatRef = useRef(splat);

  const parsed = parseTradeCoin(splat);
  const writeTradeLocator = useWriteTradeLocator();

  // 入向：URL → store。无 splat → 默认交易市场（replace 写入并补全 URL）；规范化 / 回落归各 context reconciler。
  useEffect(() => {
    splatRef.current = splat;
    const target =
      parsed === null ? classifyTradeLocator(DEFAULT_TRADE_COIN) : { kind, locator: parsed };
    writeTradeLocator(target, { replace: parsed === null });
    if (parsed === null) {
      navigate(buildTradeUrl(target.locator), { replace: true });
    }
  }, [splat, parsed, navigate, kind, writeTradeLocator]);

  // 出向：store → URL。三端 store 同时订阅（均走内核订阅 hook），跨类型切币均触发导航；guard 防回环。
  useActivePerpMarketSubscription(({ coin, intent }) => {
    if (coin === null) return;
    if (parseTradeCoin(splatRef.current) === coin) return;
    navigate(buildTradeUrl(coin), { replace: intent === "replace" });
  });
  useActiveSpotMarketSubscription(({ coin, intent }) => {
    if (parseTradeCoin(splatRef.current) === coin) return;
    navigate(buildTradeUrl(coin), { replace: intent === "replace" });
  });
  useActiveOutcomeCoinSubscription(({ slug, intent }) => {
    if (parseTradeCoin(splatRef.current) === slug) return;
    navigate(buildTradeUrl(slug), { replace: intent === "replace" });
  });

  return useSelectTradeMarket(kind);
}
