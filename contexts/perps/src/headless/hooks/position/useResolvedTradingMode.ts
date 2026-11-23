/**
 * `useResolvedTradingMode(market, addr)` —— 解析某 coin 当前权威的 marginMode + leverage。
 * 组合 `activeAssetData.leverage` 权威态 + per-coin 缓存 / Position 只读占位 + market
 * （maxLeverage 钳值 / onlyIsolated 强制 isolated），收口到纯函数 `resolveTradingMode`。
 */
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import {
  resolveTradingMode,
  type ResolvedTradingMode,
} from "../../../application/margin/tradingModePolicy";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useTradingMode } from "../../stores/useTradingMode";
import { useTradeCapacity } from "../order/useTradeCapacity";
import { usePositionForMarket } from "./usePositionForMarket";

export function useResolvedTradingMode(
  market: PerpMarket,
  addr: Address | undefined,
): ResolvedTradingMode {
  const cached = useTradingMode((s) => s.byCoin[market.coin]);
  const position = usePositionForMarket(market, addr, ACTIVE_MARKET_DATA_DEMAND);
  const authoritative = useTradeCapacity(addr, market.coin)?.tradingMode;

  return resolveTradingMode({
    market,
    ...(authoritative ? { authoritative } : {}),
    ...(position ? { position } : {}),
    ...(cached ? { cached } : {}),
  });
}
