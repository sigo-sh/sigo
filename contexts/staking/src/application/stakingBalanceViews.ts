/**
 * Staking Balance 四行 / 页头卡 / 账户汇总的投影（纯函数，经 `/shell` 给壳）：壳拿算好的余额、行与已格式化的数，
 * 公式留在 application / domain（ADR-0009）。跨 context 组合（spot HYPE 可动用额）由壳注入（ADR 0107-staking-standalone-surface-and-master-signed-writes D4）。
 */
import { STAKING_TOKEN_COIN, type Validator } from "../domain/Staking";
import {
  buildStakingBalances,
  hasStakedHype,
  projectStakingBalanceRows,
  type StakingBalanceRow,
  type StakingBalanceRowsOptions,
  type StakingBalances,
  type StakingBalancesInput,
} from "./stakingBalances";
import { formatHypeAmount, formatHypeInteger, formatStakingAccountHype } from "./stakingFormat";
import { totalNetworkStakeHype } from "./stakingRows";

const NO_BALANCES = buildStakingBalances({ spotAvailableHype: undefined, summary: undefined });

/** 余额四段（数据未到一律 0，官方同款）+ 是否已有委托（Unstake 写入口判据）。 */
export function stakingBalancesView(input: StakingBalancesInput): {
  readonly balances: StakingBalances;
  readonly hasStake: boolean;
  /** 已委托量的展示值：`1.00000000 HYPE`（同 Staking Balance 行口径）。 */
  readonly totalStakedText: string;
} {
  const balances = buildStakingBalances(input);
  return {
    balances,
    hasStake: hasStakedHype(balances),
    totalStakedText: `${formatHypeAmount(balances.totalStakedHype)} ${STAKING_TOKEN_COIN}`,
  };
}

/**
 * Staking Balance 行（官方行序、8 位小数，key → 文案留壳）。`balances` 未到 ⇒ 按全 0 出行序，
 * 壳自行把值换成占位。
 */
export function stakingBalanceRowsOf(
  balances: StakingBalances | undefined,
  options?: StakingBalanceRowsOptions,
): StakingBalanceRow[] {
  return projectStakingBalanceRows(balances ?? NO_BALANCES, options);
}

/**
 * 页头两项：全网 Total Staked（Σ validator stake，HL 无此 endpoint，客户端自算）与用户 Your Stake，
 * 均为整数 floor、不带单位。任一源未到 ⇒ undefined（壳出占位）。
 */
export function stakingHeadlineOf(
  validators: readonly Validator[] | undefined,
  balances: StakingBalances | undefined,
): { readonly networkStakeText: string | undefined; readonly yourStakeText: string | undefined } {
  return {
    networkStakeText:
      validators === undefined ? undefined : formatHypeInteger(totalNetworkStakeHype(validators)),
    yourStakeText: balances === undefined ? undefined : formatHypeInteger(balances.totalStakedHype),
  };
}

/**
 * Portfolio 统计卡 Staking Account 行：`1,235 HYPE`（整数四舍五入，官方同口径）；未知 ⇒ `--`。
 */
export function stakingAccountHypeText(hype: string | undefined): string {
  return hype === undefined ? "--" : `${formatStakingAccountHype(hype)} ${STAKING_TOKEN_COIN}`;
}
