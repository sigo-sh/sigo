/**
 * feeTier —— HL 费率档位判定公式（纯函数，全程 BigNumber）。
 *
 * 判档口径取自官方前端 bundle（SIGLA-1158 spike，见 docs/spikes/2026-10-12-hl-fee-tier/FINDINGS.md）：
 * 14D 加权量 **严格大于** `ntlCutoff` 才进入该档（恰好等于 cutoff 仍在低一档）；
 *  * 依据：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

/** 加权量落在第几档：Tier 0 = 未超过任何 cutoff，Tier n = 超过前 n 个 cutoff（cutoffs 升序）。 */
export function resolveFeeTierIndex(
  weightedVolume: BigNumber,
  cutoffs: ReadonlyArray<BigNumber>,
): number {
  return cutoffs.filter((cutoff) => weightedVolume.gt(cutoff)).length;
}

/** 费率叠加折扣：`rate × (1 − discount)`。官方 Fee Schedule 表与 maker 返佣行之外的所有格都用它。 */
export function applyDiscount(rate: string, discount: BigNumber): string {
  return safeBN(rate).times(safeBN(1).minus(discount)).toFixed();
}
