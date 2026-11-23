import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { CredentialBalance } from "../../value-objects/model/credentialBalance";

// 平台软闸（ADR-0239 §8 / ADR-0255 §8，SIGLA-1951 / SIGLA-2202）：当日托管 / 云电脑总花费对各自的平台日预算；平台硬闸 = provider
// 预付余额，低于阈值告警。纯判定，IO（AE 聚合、KV、余额端点、飞书）在 apps/bot。

const MICRO_USD_PER_USD = 1_000_000;

/** 当日总花费达到平台日预算 ⇒ 熔断（预算 0 = 只关这一面的开关）；托管与云电脑共用同一判据。 */
export function dailyBudgetExceeded(spentUsd: string, budgetUsd: string): boolean {
  return safeBN(spentUsd).gte(budgetUsd);
}

/**
 * 一次扣账写进运营指标的金额：micro-USD 整数（向上取整，宁高勿低）。AE 的数值列是 float64，整数加总在 2^53 内无漂移，
 * 聚合出来再转回美元十进制串比预算。
 */
export function costMicroUsd(costUsd: string): string {
  return safeBN(costUsd).times(MICRO_USD_PER_USD).integerValue(BigNumber.ROUND_CEIL).toFixed();
}

/** 按币种配的告警阈值（币种代码 → 非负十进制串）；不做汇率换算，账户是什么币就按什么币比。 */
export type ProviderBalanceThresholds = Readonly<Record<string, string>>;

export type ProviderBalanceVerdict =
  | {
      readonly kind: "ok" | "low";
      readonly currency: string;
      readonly amount: string;
      readonly threshold: string;
    }
  /** 查不到 / 余额里没有任何已配阈值的币种 / 金额读不懂：不当成充足；`currencies` 是实际返回的币种（查不到为空）。 */
  | { readonly kind: "unknown"; readonly currencies: readonly string[] };

/** provider 预付余额对按币种阈值：取余额里第一个有阈值（且金额读得懂）的币种直接比较，低于阈值 ⇒ `low`。 */
export function providerBalanceVerdict(
  balance: CredentialBalance | null,
  thresholds: ProviderBalanceThresholds,
): ProviderBalanceVerdict {
  if (balance === null || balance.kind !== "amounts") return { kind: "unknown", currencies: [] };
  for (const { currency, amount } of balance.amounts) {
    const threshold = Object.hasOwn(thresholds, currency) ? thresholds[currency] : undefined;
    if (threshold === undefined || BigNumber(amount).isNaN()) continue;
    return {
      kind: BigNumber(amount).lt(threshold) ? "low" : "ok",
      currency,
      amount,
      threshold,
    };
  }
  return { kind: "unknown", currencies: balance.amounts.map((entry) => entry.currency) };
}
