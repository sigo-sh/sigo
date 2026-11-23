/**
 * useRememberTradeMarket —— 交易页把「已落地的合法市场」写进导航记忆（SIGLA-1089）。
 *
 * 由各 kind 绑定件调用，传入**已解析出市场**时它的 URL 形态 coin（未解析传 undefined）。
 * 只在它与当前 URL splat 对齐时落盘：
 * - 非法 coin（`/trade/NOTACOIN`）解析不出市场 ⇒ 不记，reconciler 自愈后记最终合法市场；
 * - 切 kind / 切币那一帧 store 可能还挂着上一个市场（子组件 effect 先于 `useTradeUrlSync`
 *   的入向 effect）⇒ 与 URL 不等，不记。
 */
import { useEffect } from "react";
import { getRouteApi } from "@tanstack/react-router";

import { rememberTradeMarket } from "@/platform/routing/lastTradeMarket";

import { parseTradeCoin } from "./routing/tradePairUrl";

const routeApi = getRouteApi("/$locale/trade/$");

export function useRememberTradeMarket(resolvedCoin: string | undefined): void {
  const { _splat: splat } = routeApi.useParams();
  const settledCoin =
    resolvedCoin !== undefined && resolvedCoin === parseTradeCoin(splat) ? resolvedCoin : null;

  useEffect(() => {
    if (settledCoin !== null) rememberTradeMarket(settledCoin);
  }, [settledCoin]);
}
