/**
 * Stake / Unstake 弹窗里 validator 选择器的候选项(application service)。
 *
 * 官方同序:按右侧量 desc。⚠️ **不过滤 jailed** —— 官方下拉照列(只打 OFFLINE 标),
 * 用户可能正需要从一个已监禁的 validator 解委托。金额比较全程 BigNumber。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { Delegation, Validator } from "../domain/Staking";

export interface ValidatorOption {
  readonly validator: Validator;
  /** 右侧紧凑量:stake 模式给 validator 总质押,unstake 模式给用户在该 validator 的委托量。 */
  readonly amountHype: string;
}

export function buildValidatorOptions(
  validators: readonly Validator[],
  delegations: readonly Delegation[],
  unstaking: boolean,
): ValidatorOption[] {
  const stakeByValidator = new Map(
    delegations.map((d) => [d.validator.toLowerCase(), d.amountHype]),
  );
  return (
    validators
      .flatMap((validator) => {
        const yourStake = stakeByValidator.get(validator.address.toLowerCase());
        // unstake 只列有委托的;stake 列全部(含 jailed)。
        if (unstaking) return yourStake === undefined ? [] : [{ validator, amountHype: yourStake }];
        return [{ validator, amountHype: validator.stakeHype }];
      })
      // 裸 Number 相减在大数 / 长尾数上会错序。
      .sort((a, b) => safeBN(b.amountHype).comparedTo(safeBN(a.amountHype)) ?? 0)
  );
}

/** week 窗口的预测 APR(0–1 小数 → 百分比字符串,×100 全程 BigNumber);缺样本 → null。不做样本齐位判据。 */
export function predictedWeekAprPct(validator: Validator): string | null {
  const apr = validator.stats.week?.predictedApr;
  return apr === undefined ? null : safeBN(apr).times(100).toFixed();
}

/** 按地址(大小写不敏感)定位验证人;未选(null)/ 不在列表 → undefined。同 `findDelegation` 的键口径。 */
export function findValidator(
  validators: readonly Validator[],
  address: string | null,
): Validator | undefined {
  if (address === null) return undefined;
  const key = address.toLowerCase();
  return validators.find((v) => v.address.toLowerCase() === key);
}

/**
 * 委托地址 → `名字: 地址` 的展示标签(Action History 表格与 CSV 共用)。
 * 地址大小写不敏感;不在 validator 列表里的,名字留空(官方同款 `: 0x…`)。
 */
export function validatorLabeler(validators: readonly Validator[]): (address: string) => string {
  const nameByValidator = new Map(validators.map((v) => [v.address.toLowerCase(), v.name]));
  return (address) => `${nameByValidator.get(address.toLowerCase()) ?? ""}: ${address}`;
}
