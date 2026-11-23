/**
 * IMCalculator — HL 初始保证金 / 初始保证金率计算（纯函数）。
 *
 * HL 协议公式（gitbook /trading/margining）：
 *   `margin = position_size * mark_price / leverage`
 *
 * 设计要点：
 * - 所有金融数值入口 BigNumber 友好；safeBN 三守卫
 * - leverage ≤ 0 → 返回 0（守卫除零，UI 不会泄漏 NaN）
 * - 输出 BigNumber；quote 金额格式化交给 `@sigla/shared-kernel` 的四门（ADR-0132）
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

/**
 * 初始保证金 = `|size| × price ÷ leverage`。
 * `leverage ≤ 0` 直接返回 0。
 */
export function calcInitialMargin(args: {
  readonly absSize: Numeric;
  readonly price: Numeric;
  readonly leverage: number;
}): BigNumber {
  if (args.leverage <= 0) return new BigNumber(0);
  const size = safeBN(args.absSize).abs();
  const price = safeBN(args.price);
  return size.multipliedBy(price).dividedBy(args.leverage);
}

/**
 * 初始保证金率 = `1 / leverage`。
 * `leverage ≤ 0` 返回 0。
 */
export function calcInitialMarginRate(leverage: number): BigNumber {
  if (leverage <= 0) return new BigNumber(0);
  return new BigNumber(1).dividedBy(leverage);
}
