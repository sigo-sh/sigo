import { DEFAULT_DAILY_ALLOWANCE_MICRO_USD } from "../../value-objects/botConfig";

/**
 * 当日每日额度的金额（micro-USD 整数的十进制串）：free 档 = KV 运营覆盖 > 权益种子值 > 代码缺省；付费档 = 权益值 > 代码缺省
 *（KV 覆盖只调 free 档，付费档的额度是买来的，不被运营参数改小；全局止血靠熔断，ADR-0239 §8）。
 */
export function dailyAllowanceMicroUsdFor(
  /** model-access 的 `HostedEntitlement` 里本公式读的两项（结构子集，核心不依赖 model-access）。 */
  entitlement: { readonly free: boolean; readonly dailyAllowanceMicroUsd: string | null },
  freeOverrideMicroUsd: string | null,
): string {
  if (entitlement.free && freeOverrideMicroUsd !== null) return freeOverrideMicroUsd;
  return entitlement.dailyAllowanceMicroUsd ?? DEFAULT_DAILY_ALLOWANCE_MICRO_USD;
}
