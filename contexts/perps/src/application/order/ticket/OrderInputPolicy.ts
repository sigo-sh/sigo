import { acceptsHlSizeInput, QUOTE_DISPLAY_DECIMALS } from "@sigla/shared-kernel";
import { acceptsScaleSizeSkewInput, acceptsScaleTotalOrdersInput } from "@sigla/trading-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";

/**
 * 价格输入接纳策略：非法键入串不进入 draft，避免 UI 展示一个最终会被协议拒绝的形态。
 * 判的是**字符串**（尾随零 / 尾随点计入），所有价格框共用这一套（SIGLA-1119）；
 * 空值 / 单独小数点是输入中间态，保留给用户继续编辑。
 */
export function acceptsOrderPriceInput(market: PerpMarket, value: string): boolean {
  return market.acceptsPriceInput(value);
}

/**
 * 数量输入接纳策略：非法 lot 不进入 draft；最终提交仍由 assessOrderDraft 防御校验。
 * 判的是**字符串**：`szDecimals=0` 的市场不接纳小数点（`"14."` 在 BigNumber 下会被判成合法 14，
 * SIGLA-1127 / SIGLA-1140），规则见 kernel `acceptsHlSizeInput`。
 */
export function acceptsOrderSizeInput(market: PerpMarket, value: string): boolean {
  return market.acceptsSizeInput(value);
}

/** Scale Total Orders 输入接纳策略：只收 1..100 的整数（SIGLA-1127）。 */
export function acceptsOrderScaleTotalOrdersInput(value: string): boolean {
  return acceptsScaleTotalOrdersInput(value);
}

/** Scale Size Skew 输入接纳策略：最多 2 位小数且 ≤ 100（SIGLA-1127）。 */
export function acceptsOrderScaleSizeSkewInput(value: string): boolean {
  return acceptsScaleSizeSkewInput(value);
}

/**
 * Size 输入框切 quote(USDC) 计价档时的接纳策略：小数位超 `QUOTE_DISPLAY_DECIMALS` 不进 draft。
 * ⚠️ 精度源是 UI 一致性选择（仿 HL 官方前端），不是协议规则——协议 `szDecimals` 只管 base
 * token，quote 输入没有对应的协议精度约束，故不接受 `market`，见 `QUOTE_DISPLAY_DECIMALS` 注释。
 */
export function acceptsOrderQuoteInput(value: string): boolean {
  return acceptsHlSizeInput(value, QUOTE_DISPLAY_DECIMALS);
}

/** 数量百分比输入接纳策略：允许清空中间态，最终值只接受 0–100 的整数。 */
export function acceptsOrderSizePercentInput(value: string): boolean {
  if (value === "") return true;
  return /^(?:\d|[1-9]\d|100)$/.test(value);
}
