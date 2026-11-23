/**
 * Validator Performance 表的行投影(application service,ADR-0009)。
 *
 * 这里承载**跨行派生**——「样本齐位」判据只有拿到全体 validator 才算得出,
 * 因此绝不下放到 UI 逐行判。见 contexts/staking/CONTEXT.md「样本齐位」。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { Delegation, StatsBucket, Validator } from "../domain/Staking";

export interface ValidatorRow {
  readonly validator: Validator;
  /** 当前用户对该 validator 的委托量(十进制 HYPE);无委托为 null(官方显示 "-")。 */
  readonly yourStakeHype: string | null;
  /** 百分比字符串(已 ×100);null = 官方的 `N/A`(样本不齐位)。 */
  readonly uptimePct: string | null;
  /** 百分比字符串(已 ×100);null = 官方的 `N/A`(样本不齐位)。 */
  readonly aprPct: string | null;
}

function normalizeAddressKey(address: string): string {
  return address.toLowerCase();
}

/**
 * 当前 bucket 下全体 validator 的 `nSamples` 峰值;没有任何 validator 有该 bucket 时返回 null。
 * 官方判据用的是**严格相等**这个峰值,不是「够不够多」——上线时间不足以与同侪对拍的行,
 * 其 uptime / APR 无可比性,一律 `N/A`。
 */
function peakSampleCount(validators: readonly Validator[], bucket: StatsBucket): number | null {
  let peak: number | null = null;
  for (const validator of validators) {
    const samples = validator.stats[bucket]?.nSamples;
    if (samples === undefined) continue;
    if (peak === null || samples > peak) peak = samples;
  }
  return peak;
}

/** 0–1 小数字符串 → 百分比字符串(×100);BigNumber 全程。 */
function toPercent(fraction: string): string {
  return safeBN(fraction).times(100).toFixed();
}

export function projectValidatorRows(
  validators: readonly Validator[],
  delegations: readonly Delegation[],
  bucket: StatsBucket,
): ValidatorRow[] {
  const peak = peakSampleCount(validators, bucket);
  const stakeByValidator = new Map(
    delegations.map((d) => [normalizeAddressKey(d.validator), d.amountHype]),
  );

  return validators.map((validator) => {
    const stat = validator.stats[bucket];
    const hasParity = stat !== undefined && peak !== null && stat.nSamples === peak;
    return {
      validator,
      yourStakeHype: stakeByValidator.get(normalizeAddressKey(validator.address)) ?? null,
      uptimePct: hasParity ? toPercent(stat.uptimeFraction) : null,
      aprPct: hasParity ? toPercent(stat.predictedApr) : null,
    };
  });
}

/**
 * 全网质押总量(十进制 HYPE)= Σ validator.stakeHype。
 * HL 不提供该聚合 endpoint,官方前端就是这么客户端自算的。
 */
export function totalNetworkStakeHype(validators: readonly Validator[]): string {
  return validators.reduce((sum, v) => sum.plus(safeBN(v.stakeHype)), safeBN(0)).toFixed();
}
