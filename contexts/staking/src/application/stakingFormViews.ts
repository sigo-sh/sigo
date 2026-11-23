/**
 * Transfer / Stake / Unstake 写面的表单投影（纯函数，经 `/shell` 给壳）：金额上限量化与校验、验证人候选与
 * 委托定位、1 天锁定判据。规则留在 domain / application（ADR-0009），全程 BigNumber。
 */
import type BigNumber from "bignumber.js";

import type { NumericInput } from "@sigla/shared-kernel";

import { findDelegation, isDelegationLocked } from "../domain/delegationLock";
import {
  HYPE_WEI_DECIMALS,
  type Delegation,
  type StatsBucket,
  type Validator,
} from "../domain/Staking";
import {
  quantizeStakingMaximum,
  validateStakingAmount,
  type StakingAmountIssue,
} from "../domain/stakingWei";
import { formatCompactHype, formatHypeAmount, formatStakingPercent } from "./stakingFormat";
import { projectValidatorRows } from "./stakingRows";
import {
  buildValidatorOptions,
  findValidator,
  predictedWeekAprPct,
  type ValidatorOption,
} from "./validatorOptions";

export interface StakingAmountInput {
  /** MAX：可用额向下量化到 8 位（不比协议侧真实可用额多出尾数）。 */
  readonly maximum: BigNumber;
  /** MAX 按钮填回输入框的串：上限 ≤ 0 ⇒ ""，否则 8 位定点。 */
  readonly maxInput: string;
  /** 上限的展示值（8 位小数 + 千分位，不带单位）。 */
  readonly maximumText: string;
  /** 金额校验结果；null = 可提交。 */
  readonly issue: StakingAmountIssue | null;
  /** 输入框允许的小数位（HYPE wei 精度）。 */
  readonly decimals: number;
}

/** 金额输入：`available` 是该面的可用额（Transfer 方向 / Stake 闲置 / Unstake 该笔委托量，由调用方定）。 */
export function stakingAmountInputOf(amount: string, available: NumericInput): StakingAmountInput {
  const maximum = quantizeStakingMaximum(available);
  return {
    maximum,
    maxInput: maximum.lte(0) ? "" : maximum.toFixed(HYPE_WEI_DECIMALS),
    maximumText: formatHypeAmount(maximum.toFixed()),
    issue: validateStakingAmount(amount, maximum),
    decimals: HYPE_WEI_DECIMALS,
  };
}

export interface StakingValidatorOptionView extends ValidatorOption {
  /** 右侧紧凑量（官方 `notation: "compact"`，后缀小写，不带单位）。 */
  readonly amountText: string;
  /** week 窗口预测 APR（百分比字符串，不做样本齐位判据）；缺样本 ⇒ null。 */
  readonly weekAprPct: string | null;
  /** `weekAprPct` 的展示值（2 位小数 + `%`；缺样本 ⇒ `N/A`）。 */
  readonly weekAprText: string;
}

/**
 * Stake / Unstake 验证人候选：stake 列全部（含 jailed）、unstake 只列有委托的，按右侧量 desc（官方同序）。
 */
export function stakingValidatorOptionViews(
  validators: readonly Validator[],
  delegations: readonly Delegation[],
  unstaking: boolean,
  locale: string,
): ReadonlyArray<StakingValidatorOptionView> {
  return buildValidatorOptions(validators, delegations, unstaking).map((option) => {
    const weekAprPct = predictedWeekAprPct(option.validator);
    return {
      ...option,
      amountText: formatCompactHype(option.amountHype, locale),
      weekAprPct,
      weekAprText: formatStakingPercent(weekAprPct),
    };
  });
}

/**
 * 选中验证人的委托态：验证人实体、用户在它上面的那笔委托、1 天锁定（只在 unstake 成立）。
 * 给了 `bucket` 时一并给出与验证人表同口径的 Est. APR（样本不齐位 ⇒ null）。
 */
export function stakingDelegationOf(input: {
  readonly validators: readonly Validator[];
  readonly delegations: readonly Delegation[];
  readonly validator: string | null;
  readonly unstaking: boolean;
  readonly nowMs: number;
  readonly bucket?: StatsBucket;
}): {
  readonly selected: Validator | undefined;
  readonly delegation: Delegation | undefined;
  readonly isLocked: boolean;
  readonly aprPct: string | null;
  /** `aprPct` 的展示值；null 同上。 */
  readonly aprText: string | null;
} {
  const { validators, delegations, validator, unstaking, nowMs, bucket } = input;
  const selected = findValidator(validators, validator);
  const delegation = findDelegation(delegations, validator);
  // 样本齐位的 peak 要在全体验证人上算，所以投影全表再按地址取。
  const aprPct =
    selected === undefined || bucket === undefined
      ? null
      : (projectValidatorRows(validators, delegations, bucket).find(
          (row) => row.validator.address === selected.address,
        )?.aprPct ?? null);
  return {
    selected,
    delegation,
    isLocked: unstaking && isDelegationLocked(delegation, nowMs),
    aprPct,
    aprText: aprPct === null ? null : formatStakingPercent(aprPct),
  };
}
