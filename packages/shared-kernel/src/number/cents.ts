/**
 * 单价的美分（¢）视图：¢ 只是 ×100 的单位换算（1¢ = 0.01）。跨 context 中立（outcome 概率价 0~1
 * 等按每份报价币计价的价格都适用）。**不做 tick 规整**——规整仍在原价口径上由各 context 的市场实体走。
 */
import BigNumber from "bignumber.js";

import type { Numeric } from "../money";

const CENTS_PER_UNIT = 100;

/** 单价 → 美分；非有限值 → undefined（不杜撰 0）。 */
export function unitPriceToCents(price: Numeric): BigNumber | undefined {
  const value = new BigNumber(price);
  return value.isFinite() ? value.times(CENTS_PER_UNIT) : undefined;
}

/**
 * 用户输入的美分文本 → 单价文本（下单草稿的 `price` 口径）。
 * 空串原样返回；非数字（`BigNumber("abc")` = NaN）→ 空串，不把垃圾写进草稿。
 */
export function centsToUnitPrice(cents: string): string {
  if (cents === "") return "";
  const value = new BigNumber(cents);
  return value.isFinite() ? value.div(CENTS_PER_UNIT).toFixed() : "";
}
