/**
 * PreSubmitValidator — 下单前的客户端快速校验（perps domain，纯函数）。
 *
 * 「fail fast，少打一次必失败的 /exchange」——非权威校验，HL 仍会在服务端复验。
 * 全部委托 `PerpMarket` 的协议规则方法（tick / lot / min-notional 单一源头），不自算。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { PerpMarket } from "../entities/PerpMarket";

export type PreSubmitViolation =
  | "nonPositivePrice"
  | "nonPositiveSize"
  | "invalidPriceTick"
  | "invalidSizeLot"
  | "belowMinNotional";

export interface PreSubmitInput {
  /** 限价单价格（字符串，未格式化）。 */
  readonly price: string;
  /** 数量（字符串，未格式化）。 */
  readonly size: string;
}

/**
 * 返回违规项列表（空 = 通过）。顺序稳定，便于 UI 取首条提示。
 */
export function validatePreSubmit(market: PerpMarket, input: PreSubmitInput): PreSubmitViolation[] {
  const violations: PreSubmitViolation[] = [];

  const priceOk = safeBN(input.price).isGreaterThan(0);
  const sizeOk = safeBN(input.size).isGreaterThan(0);

  if (!priceOk) violations.push("nonPositivePrice");
  if (!sizeOk) violations.push("nonPositiveSize");

  // 价格/数量为正才进一步校验 tick/lot/notional（避免对 0/负数报无意义的 tick 错）
  if (priceOk && !market.isValidPriceTick(input.price)) violations.push("invalidPriceTick");
  if (sizeOk && !market.isValidSizeLot(input.size)) violations.push("invalidSizeLot");
  if (priceOk && sizeOk && !market.isAboveMinNotional(input.price, input.size)) {
    violations.push("belowMinNotional");
  }

  return violations;
}
