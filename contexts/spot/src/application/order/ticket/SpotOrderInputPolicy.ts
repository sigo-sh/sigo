import { acceptsHlSizeInput, QUOTE_DISPLAY_DECIMALS } from "@sigla/shared-kernel";
import { acceptsScaleSizeSkewInput, acceptsScaleTotalOrdersInput } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";

/**
 * 价格输入接纳策略：非法键入串不进入 draft，避免 UI 展示一个最终会被协议拒绝的形态
 * （ADR-0140 决策 1）。判的是**字符串**（尾随零 / 尾随点计入，SIGLA-1119）；
 * 空值 / 单独小数点是输入中间态，保留给用户继续编辑。
 *
 * 与 perps `acceptsOrderPriceInput` 同一条 kernel 规则（`acceptsHlPriceInput`），但收 spot 自己的
 * `SpotMarket`（`MAX_DECIMALS = 8`），不收 `PerpMarket`（SIGLA-808 / AC1）。
 */
export function acceptsSpotOrderPriceInput(market: SpotMarket, value: string): boolean {
  return market.acceptsPriceInput(value);
}

/**
 * 数量输入接纳策略：非法 lot 不进入 draft；最终提交仍由 `assessSpotOrder` 防御校验。
 * 判的是**字符串**：`szDecimals=0` 的市场不接纳小数点（`"14."` 在 BigNumber 下会被判成合法 14，
 * SIGLA-1127 / SIGLA-1140），规则见 kernel `acceptsHlSizeInput`。
 */
export function acceptsSpotOrderSizeInput(market: SpotMarket, value: string): boolean {
  return market.acceptsSizeInput(value);
}

/** Scale Total Orders 输入接纳策略：只收 1..100 的整数（SIGLA-1127，与 perps 同口径）。 */
export function acceptsSpotScaleTotalOrdersInput(value: string): boolean {
  return acceptsScaleTotalOrdersInput(value);
}

/** Scale Size Skew 输入接纳策略：最多 2 位小数且 ≤ 100（SIGLA-1127，与 perps 同口径）。 */
export function acceptsSpotScaleSizeSkewInput(value: string): boolean {
  return acceptsScaleSizeSkewInput(value);
}

/**
 * Size 输入框切 quote(计价币) 档时的接纳策略：小数位超 `QUOTE_DISPLAY_DECIMALS` 不进 draft。
 * ⚠️ 精度源是 UI 一致性选择（仿 HL 官方前端），不是协议规则——与 perps `acceptsOrderQuoteInput`
 * 同形，见该词条注释。
 */
export function acceptsSpotOrderQuoteInput(value: string): boolean {
  return acceptsHlSizeInput(value, QUOTE_DISPLAY_DECIMALS);
}
