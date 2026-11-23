/**
 * 条件单（独立 trigger 单）domain 计算 —— 市价类保护限价换算（纯）。
 *
 * 市价类条件单（Stop/Take Market）HL 仍走 `order` 的 trigger 子类型，触发后以「保护限价」
 * 成交：`p = triggerPx × (1 ± slippage)`，buy 加 / sell 减，**基准是触发价**（非 mark/mid），
 * 再按 PerpMarket 价格规则规整。镜像 `computeMarketLimitPrice`，只把基准 mid 换成 triggerPx。
 * 全程 BigNumber（slippageBps 先除 10000，属比率，不豁免）。
 *
 * 滑点上限由调用方喂入；独立 Stop/Take Market 的调用方必须使用
 * `TRIGGER_MARKET_MAX_SLIPPAGE_BPS` 固定 10%（SIGLA-1098，2026-10-07 官方 wire 实测）。依附式 TP/SL
 * 是其它 policy，别混。
 *
 * 🔑 规整走 side-aware 的 {@link PerpMarket.roundToValidTick}（ADR-0134 决策 1），`side` 即本
 * 保护限价自己成交时的方向——与 `computeMarketLimitPrice` 同口径。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { PerpMarket } from "../entities/PerpMarket";
import type { Side } from "./marketOrder";

export function computeTriggerLimitPrice(
  market: PerpMarket,
  side: Side,
  triggerPx: string,
  slippageBps: number,
): string {
  const base = safeBN(triggerPx);
  const rate = safeBN(slippageBps).dividedBy(10_000);
  const factor = side === "buy" ? safeBN(1).plus(rate) : safeBN(1).minus(rate);
  return market.roundToValidTick(base.multipliedBy(factor), side);
}
