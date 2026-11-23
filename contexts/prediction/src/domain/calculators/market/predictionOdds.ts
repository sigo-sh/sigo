/**
 * predictionOdds — prediction 只读赔率派生（纯 calculator，全程 BigNumber）。
 *
 * 镜像 Polymarket 价格语义：价 ∈ 0..1 = 隐含概率；No = 1 − Yes；cents = 价 × 100。
 * 仅 UI 格式化（toFixed / 单位）留在壳里，派生一律走这里（不在组件/hook 里裸算）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric, type NumericInput } from "@sigla/shared-kernel";

import type { PricePoint } from "../../entities/PricePoint";

const ONE = new BigNumber(1);
const TWO = new BigNumber(2);
const HUNDRED = new BigNumber(100);

/**
 * midpoint 可信的最大买卖价差（10¢）。更宽的盘口 = 无真实市场（实测 dead market 常挂 0.01/0.99 →
 * midpoint 恒 0.5，与 REST 快照严重不符），此时 midpoint 不可信 → 退最近成交价 / null（壳回退快照）。
 */
const MAX_TRUSTED_SPREAD = new BigNumber("0.1");

/** 互补侧价（No = 1 − Yes）。CTF 全额抵押下 Yes/No 恰背书 $1 的直接推论。 */
export function complementPrice(price: Numeric): BigNumber {
  return ONE.minus(safeBN(price));
}

/** 价（0..1）→ 美分（0..100）；UI 再 `toFixed(0)` 显示为「54¢」。 */
export function priceToCents(price: Numeric): BigNumber {
  return safeBN(price).times(HUNDRED);
}

/** WS 价观测（结构式入参，不引 infra 类型）→ 实时隐含概率。 */
export interface PriceObservationInput {
  readonly bestBid: NumericInput | null;
  readonly bestAsk: NumericInput | null;
  readonly lastTradePrice: NumericInput | null;
}

/**
 * 实时隐含概率：盘口双侧齐 **且价差 ≤ 10¢** → midpoint `(bid+ask)/2`（镜像 Polymarket UI 概率）；
 * 盘口过宽（无真实市场）或缺一侧 → 退最近成交价；皆缺（冷启动 / 空盘口无成交）→ null（壳回退 REST 快照）。
 */
export function observedProbability(input: PriceObservationInput): BigNumber | null {
  if (input.bestBid !== null && input.bestAsk !== null) {
    const bid = safeBN(input.bestBid);
    const ask = safeBN(input.bestAsk);
    if (ask.minus(bid).abs().lte(MAX_TRUSTED_SPREAD)) {
      return bid.plus(ask).div(TWO);
    }
  }
  if (input.lastTradePrice !== null) return safeBN(input.lastTradePrice);
  return null;
}

/** 概率历史区间变动 = 末点 − 首点概率（pts，可正可负）；不足 2 点 → null。 */
export function priceHistoryDelta(points: readonly PricePoint[]): BigNumber | null {
  if (points.length < 2) return null;
  return points[points.length - 1]!.probability.minus(points[0]!.probability);
}
