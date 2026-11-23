/**
 * Staking Balance 四行(页面右卡与 Transfer / Stake 两个写面共用,官方也是同一个组件)。
 *
 * 跨 context 组合只发生在壳层(ADR-0107 D4):「Available to Transfer」= spot HYPE 可动用额,
 * 由壳从 `@sigla/spot` 取到后注入,本模块不依赖 spot。金额一律 8 位小数(ADR-0107 D3)。
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { StakingSummary } from "../domain/Staking";
import { formatHypeAmount } from "./stakingFormat";

export interface StakingBalances {
  /** spot 钱包可动用 HYPE(total − (spotHold ?? hold)),壳层注入。 */
  readonly availableToTransferHype: string;
  /** staking 账户内未委托的闲置。 */
  readonly availableToStakeHype: string;
  /** 已委托。 */
  readonly totalStakedHype: string;
  readonly pendingWithdrawalHype: string;
  readonly nPendingWithdrawals: number;
}

export interface StakingBalancesInput {
  /** spot HYPE 可动用额(十进制字符串);未到 = undefined。 */
  readonly spotAvailableHype: string | undefined;
  readonly summary: StakingSummary | undefined;
}

const ZERO = "0";

/** 数据未到时一律 0(官方同款,不出骨架)。 */
export function buildStakingBalances({
  spotAvailableHype,
  summary,
}: StakingBalancesInput): StakingBalances {
  return {
    availableToTransferHype: spotAvailableHype ?? ZERO,
    availableToStakeHype: summary?.undelegatedHype ?? ZERO,
    totalStakedHype: summary?.delegatedHype ?? ZERO,
    pendingWithdrawalHype: summary?.pendingWithdrawalHype ?? ZERO,
    nPendingWithdrawals: summary?.nPendingWithdrawals ?? 0,
  };
}

/** staking 账户内 HYPE 总额：已委托 + 未委托闲置 + 7 天提取队列中的（权益汇总口径，全程 BigNumber）。 */
export function totalStakingAccountHype(summary: StakingSummary): BigNumber {
  return safeBN(summary.delegatedHype)
    .plus(summary.undelegatedHype)
    .plus(summary.pendingWithdrawalHype);
}

/**
 * 是否已有委托(Total Staked > 0)——写入口的 Unstake 判据(web 零委托时不渲染,mobile 按稿置灰)。
 * 两壳共用,金额比较全程 BigNumber。
 */
export function hasStakedHype(balances: StakingBalances): boolean {
  return safeBN(balances.totalStakedHype).gt(0);
}

/** 四行的稳定 key,顺序即官方行序;key → 文案留在各壳 i18n。 */
export type StakingBalanceRowKey =
  "availableToTransfer" | "availableToStake" | "totalStaked" | "pendingWithdrawals";

export interface StakingBalanceRow {
  readonly key: StakingBalanceRowKey;
  /** 已格式化的展示值,如 `1.00000000 HYPE (2)`。 */
  readonly value: string;
}

export interface StakingBalanceRowsOptions {
  /** 该面不展示的行(如 Stake 面隐藏 Available to Transfer 与 Pending)。 */
  readonly hide?: readonly StakingBalanceRowKey[];
}

export function projectStakingBalanceRows(
  balances: StakingBalances,
  { hide = [] }: StakingBalanceRowsOptions = {},
): StakingBalanceRow[] {
  const pendingSuffix =
    balances.nPendingWithdrawals > 0 ? ` (${balances.nPendingWithdrawals})` : "";
  const rows: StakingBalanceRow[] = [
    {
      key: "availableToTransfer",
      value: `${formatHypeAmount(balances.availableToTransferHype)} HYPE`,
    },
    { key: "availableToStake", value: `${formatHypeAmount(balances.availableToStakeHype)} HYPE` },
    { key: "totalStaked", value: `${formatHypeAmount(balances.totalStakedHype)} HYPE` },
    {
      key: "pendingWithdrawals",
      value: `${formatHypeAmount(balances.pendingWithdrawalHype)} HYPE${pendingSuffix}`,
    },
  ];
  return rows.filter((row) => !hide.includes(row.key));
}
