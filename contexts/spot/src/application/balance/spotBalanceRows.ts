// 现货余额展示投影（SIGLA-596）—— 余额 × markPx 的估值是**跨聚合派生**（要 spotAssetCtxs 的
// markPx），按 ADR-0009 落 application service，不塞进 SpotBalance、也不许壳里裸算。
// 估值价口径与官方 Balances 一致：markPx（不是 allMids 的 midPx，薄盘上两者差 2.5%+，SIGLA-64），
// 无直报价市场时经 quote token 一跳折算（SIGLA-1249，`useSpotValuationPx`）。
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { SpotBalance } from "../../domain/entities/SpotBalance";

export interface SpotBalanceRow {
  readonly balance: SpotBalance;
  /** USDC Value = total × markPx；估值价缺席（无直报价亦无一跳路由 / ctx 未到）为 null，不臆造 0。 */
  readonly usdcValue: BigNumber | null;
}

export interface SpotBalanceRowsInput {
  readonly balances: ReadonlyArray<SpotBalance>;
  /** 按 balance 取 USDC 估值价（`useSpotValuationPx` 的形状）。 */
  readonly markPxFor: (balance: SpotBalance) => string | null;
}

/** 估值高的排前面；估不出值的行沉底并按显示名稳定排序（避免每帧抖动）。 */
function compareRows(left: SpotBalanceRow, right: SpotBalanceRow): number {
  if (left.usdcValue === null || right.usdcValue === null) {
    if (left.usdcValue !== null) return -1;
    if (right.usdcValue !== null) return 1;
    return left.balance.displayName.localeCompare(right.balance.displayName);
  }
  // comparedTo 对 NaN 返回 null（safeBN 已挡住，仍显式兜底成「不换序」）。
  return right.usdcValue.comparedTo(left.usdcValue) ?? 0;
}

/** 现货余额 → 可渲染行（零余额剔除 + 估值 + 排序）；格式化仍归壳。 */
export function projectSpotBalanceRows(input: SpotBalanceRowsInput): ReadonlyArray<SpotBalanceRow> {
  return input.balances
    .filter((balance) => balance.total.isGreaterThan(0))
    .map((balance): SpotBalanceRow => {
      const markPx = input.markPxFor(balance);
      return {
        balance,
        usdcValue: markPx === null ? null : balance.total.multipliedBy(safeBN(markPx)),
      };
    })
    .sort(compareRows);
}
