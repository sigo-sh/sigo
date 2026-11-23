/**
 * PnLCalculator — HL 仓位 PnL 计算（纯函数）。
 *
 * 公式（HL gitbook /trading/margining 描述 + 业界标准）：
 *   unrealized_pnl = signed_size × (mark_price - entry_price)
 *   return_on_equity = unrealized_pnl ÷ initial_margin
 *
 * 设计要点：
 * - `signedSize` 是 HL `szi`：+long / -short / 0=flat；符号自动决定 PnL 方向
 * - 减仓时的 realized PnL = (fill_price - entry_price) × |fill_size| × dir
 *   买入减空头：dir=+1（fillPrice 低于 entry → 赚）
 *   卖出减多头：dir=+1（fillPrice 高于 entry → 赚）
 *   增仓返回 0（caller 应该自己判断）
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

/**
 * 未实现 PnL = `signedSize × (markPrice - entryPrice)`。
 * - long: mark > entry → +；mark < entry → -
 * - short（signedSize < 0）：mark > entry → -；mark < entry → +
 */
export function calcUnrealizedPnL(args: {
  readonly signedSize: Numeric;
  readonly entryPrice: Numeric;
  readonly markPrice: Numeric;
}): BigNumber {
  const size = safeBN(args.signedSize);
  const entry = safeBN(args.entryPrice);
  const mark = safeBN(args.markPrice);
  return size.multipliedBy(mark.minus(entry));
}

/**
 * Return on Equity = unrealizedPnL ÷ initialMargin。
 * 0–1 小数（0.5 = 50%）；initialMargin ≤ 0 守卫返回 0。
 */
export function calcReturnOnEquity(args: {
  readonly unrealizedPnL: Numeric;
  readonly initialMargin: Numeric;
}): BigNumber {
  const im = safeBN(args.initialMargin);
  if (im.isLessThanOrEqualTo(0)) return new BigNumber(0);
  return safeBN(args.unrealizedPnL).dividedBy(im);
}

/**
 * 减仓时的 realized PnL。
 * - `side`：fill 方向；buy 减空头（previous short → buy back），sell 减多头（previous long → sell off）
 * - 平多头：(fillPrice - entryPrice) × fillSize
 * - 平空头：(entryPrice - fillPrice) × fillSize
 * - 增仓（buy 增多 / sell 加空）：caller 不应调用；这里防御性返回 0
 *
 * 注：增/减仓判定需要 caller 比较 fill 后剩余 size 与 origSize。此函数只算「given 已减仓」的 realized。
 */
export function calcRealizedPnLFromReducingFill(args: {
  readonly side: "buy" | "sell";
  readonly fillPrice: Numeric;
  readonly fillSize: Numeric;
  readonly entryPrice: Numeric;
  /**
   * 该 fill 是否在减仓侧。若不是减仓（增仓 / 反向开新仓），返回 0。
   * 由 caller 判断（基于持仓前后变化）；默认 true 让单元易测。
   */
  readonly isReducing?: boolean;
}): BigNumber {
  if (args.isReducing === false) return new BigNumber(0);
  const fillSize = safeBN(args.fillSize).abs();
  const fillPx = safeBN(args.fillPrice);
  const entry = safeBN(args.entryPrice);
  if (args.side === "sell") {
    // 平多头：sell 收到高于 entry 是赚
    return fillPx.minus(entry).multipliedBy(fillSize);
  }
  // 平空头：buy 付出低于 entry 是赚
  return entry.minus(fillPx).multipliedBy(fillSize);
}
