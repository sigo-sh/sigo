/**
 * market 单 → 保护价换算（perps domain，纯）。
 *
 * HL 无原生市价单：市价 = 在 mid 上叠加 slippage 上限的 IOC 语义限价单（wire tif 见 {@link MARKET_ORDER_TIF}）
 *（buy → mid×(1+bps)，sell → mid×(1-bps)），再按 PerpMarket 价格规则规整。
 * 全程 BigNumber（slippageBps 先除 10000，属比率，不豁免）。
 *
 * 🔑 规整走 side-aware 的 {@link PerpMarket.roundToValidTick}（ADR-0134 决策 1）：`side` 是**本单
 * 真实方向**——平仓 / 依附 TP/SL 传进来的是退出方向，与主单相反，调用方已负责给对。
 */
import { safeBN } from "@sigla/shared-kernel";
import { effectiveMarketSlippageRate } from "@sigla/trading-kernel";

import type { PerpMarket } from "../entities/PerpMarket";

/** 下单方向（domain 概念）。 */
export type Side = "buy" | "sell";
/** HL TIF：Gtc / Ioc / Alo(post-only)。 */
export type TimeInForce = "Gtc" | "Ioc" | "Alo";

/**
 * 市价单 wire tif：官方前端所有市价路径（下单区 Market / 行内 Market Close / Reverse / Close All）
 * 都发 `FrontendMarket`（IOC 语义，历史 orderType 记为 `Market`；发 `Ioc` 会记成 `Limit`）。
 * exchange 文档请求枚举只列 Gtc/Ioc/Alo，`FrontendMarket` 见 info 返回枚举——口径以官方 wire 为准
 *（SIGLA-255 / SIGLA-1029）。低层 action 仍要求 p，保护价不变。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 */
export const MARKET_ORDER_TIF = "FrontendMarket";
export type MarketOrderTif = typeof MARKET_ORDER_TIF;

export function computeMarketLimitPrice(
  market: PerpMarket,
  side: Side,
  mid: string,
  slippageBps: number,
): string {
  const m = safeBN(mid);
  const rate = effectiveMarketSlippageRate(side, slippageBps);
  const factor = side === "buy" ? safeBN(1).plus(rate) : safeBN(1).minus(rate);
  return market.roundToValidTick(m.multipliedBy(factor), side);
}
