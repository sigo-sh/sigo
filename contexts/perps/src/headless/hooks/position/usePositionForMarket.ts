/**
 * `usePositionForMarket(market, addr, demand)` —— 某 market 当前仓位的唯一读口（SIGLA-1310）。
 *
 * 主 DEX 市场继续走 `useAccountSummary`（零回归风险）；HIP-3 市场的仓位在所属 DEX 的
 * clearinghouse 里，主 DEX 摘要查不到（HL 文档："Each perp dex features independent margining"，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals），
 * 改走全 DEX 持仓读模型 {@link usePerpsDexPositions}。
 *
 * 两壳下单区 / Margin Mode 切换前置判定都应消费这一个口，不要各自重算 `account.findPosition`。
 */
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { findPositionInDexes } from "../../../application/position/positionsSelectors";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import { useAccountSummary } from "../account/useAccountRead";
import { usePerpsDexPositions } from "./usePerpsDexPositions";

export function usePositionForMarket(
  market: PerpMarket,
  addr: Address | undefined,
  demand: MarketDataDemand,
): Position | undefined {
  const account = useAccountSummary(addr, demand).data;
  const dexPositions = usePerpsDexPositions(addr, demand).data;
  return market.isMainDex
    ? account?.findPosition(market.coin)
    : findPositionInDexes(dexPositions, market.coin);
}
