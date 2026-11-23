// Send / EVM Transfer 下拉估值公式（SIGLA-1293）：口径与 `@sigla/spot`
// `spotBalanceRows.ts` 的 USDC Value（`total × markPx`）一致——markPx 缺席为 null，不臆造 0。
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

/** 持仓量 × markPx 的 USDC 估值；markPx 缺席（无直报价市场 / 未就绪）为 null。 */
export function usdcValuationFor(amount: BigNumber, markPx: string | null): BigNumber | null {
  return markPx === null ? null : amount.multipliedBy(safeBN(markPx));
}

/**
 * 估值高的排前面；估不出值的项沉底并按 `coin` 稳定排序（避免每帧抖动）。
 * 同 `@sigla/spot` `spotBalanceRows.ts` 的 `compareRows`。
 */
export function compareByUsdcValuationDesc<
  T extends { readonly usdcValue: BigNumber | null; readonly coin: string },
>(left: T, right: T): number {
  if (left.usdcValue === null || right.usdcValue === null) {
    if (left.usdcValue !== null) return -1;
    if (right.usdcValue !== null) return 1;
    return left.coin.localeCompare(right.coin);
  }
  // comparedTo 对 NaN 返回 null（safeBN 已挡住，仍显式兜底成「不换序」）。
  return right.usdcValue.comparedTo(left.usdcValue) ?? 0;
}
