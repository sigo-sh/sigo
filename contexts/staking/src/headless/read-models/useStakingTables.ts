/**
 * 三张 staking 表（Validator Performance / Reward History / Action History）的读模型 hook：
 * 壳拿排好序、已格式化的展示行与排序 / 统计窗口状态，投影与排序公式留在 application（ADR-0009）。
 * 取整方向逐列照官方（ADR 0107-staking-standalone-surface-and-master-signed-writes D3），格式化口径见 `application/stakingFormat`。
 */
import { useState } from "react";

import {
  buildStakingActionCsv,
  buildStakingRewardCsv,
  STAKING_ACTION_CSV_FILE_NAME,
  STAKING_REWARD_CSV_FILE_NAME,
} from "../../application/export/stakingCsv";
import {
  formatHypeActionAmount,
  formatHypeAmount,
  formatHypeInteger,
  formatStakingPercent,
  formatYourStakeHype,
  NO_VALUE,
} from "../../application/stakingFormat";
import { projectValidatorRows, type ValidatorRow } from "../../application/stakingRows";
import {
  nextStakingSort,
  sortStakingActions,
  sortStakingRewards,
  sortValidatorRows,
  type ActionSort,
  type ActionSortKey,
  type RewardSort,
  type RewardSortKey,
  type ValidatorSort,
  type ValidatorSortKey,
} from "../../application/stakingSort";
import { validatorLabeler } from "../../application/validatorOptions";
import {
  DEFAULT_STATS_BUCKET,
  SELECTABLE_STATS_BUCKETS,
  type Delegation,
  type StakingAction,
  type StakingRewardEntry,
  type StatsBucket,
  type Validator,
} from "../../domain/Staking";
import { validatorStatus, type ValidatorStatus } from "../../domain/validatorStatus";
import {
  useStakingActionSort,
  useStakingRewardSort,
  useStakingValidatorSort,
} from "../stores/stakingOrderingPreference";

/** 验证人表展示行：行投影 + 状态 + 已格式化的各列（不带单位，单位与遮罩留壳）。 */
export interface StakingValidatorDisplayRow extends ValidatorRow {
  readonly status: ValidatorStatus;
  readonly text: {
    /** 全网 Stake 列：整数 floor。 */
    readonly stake: string;
    /** Your Stake 列：整数 round；无委托 ⇒ 官方 `-`。 */
    readonly yourStake: string;
    /** 样本不齐位 ⇒ 官方 `N/A`。 */
    readonly uptime: string;
    readonly apr: string;
    readonly commission: string;
  };
}

export interface StakingRewardDisplayRow extends StakingRewardEntry {
  /** 8 位小数 + 千分位（不带单位）。 */
  readonly amountText: string;
}

export interface StakingActionDisplayRow extends StakingAction {
  /** 去尾零 + 千分位（不带单位）。 */
  readonly amountText: string;
  /** `名字: 地址`；无 validator（划转 / 提取）⇒ 官方 `-`。 */
  readonly validatorText: string;
}

/** CSV 导出：文件名（官方同名）+ 按当前排序生成内容；壳只负责落盘。 */
export interface StakingCsvExport {
  readonly fileName: string;
  readonly build: (locale: string) => string;
}

interface StakingTableSort<K extends string, S> {
  readonly sort: S;
  /** 点列头 / 选排序项：新列从默认方向起、同列翻向（`nextStakingSort`）。 */
  readonly onSortChange: (key: K) => void;
}

/** 单行展示投影（`useStakingValidatorTable` 逐行用；`/testing` 门给壳测试摆单行）。 */
export function toValidatorDisplayRow(row: ValidatorRow): StakingValidatorDisplayRow {
  return {
    ...row,
    status: validatorStatus(row.validator),
    text: {
      stake: formatHypeInteger(row.validator.stakeHype),
      yourStake: row.yourStakeHype === null ? NO_VALUE : formatYourStakeHype(row.yourStakeHype),
      uptime: formatStakingPercent(row.uptimePct),
      apr: formatStakingPercent(row.aprPct),
      commission: formatStakingPercent(row.validator.commissionPct),
    },
  };
}

/**
 * Validator Performance 表：统计窗口（各实例各自保留，默认 7D）+ 持久化排序（SIGLA-1323）+ 展示行。
 * 「N/A」由样本齐位判据给出（`projectValidatorRows` 跨行派生），壳里不自造兜底。
 */
export function useStakingValidatorTable(
  validators: readonly Validator[],
  delegations: readonly Delegation[],
): StakingTableSort<ValidatorSortKey, ValidatorSort> & {
  readonly bucket: StatsBucket;
  readonly setBucket: (bucket: StatsBucket) => void;
  /** 可选统计窗口（24h / 7D / 30D，官方选择器同此三档）。 */
  readonly buckets: readonly StatsBucket[];
  readonly rows: ReadonlyArray<StakingValidatorDisplayRow>;
} {
  const [bucket, setBucket] = useState<StatsBucket>(DEFAULT_STATS_BUCKET);
  const [sort, setSort] = useStakingValidatorSort();
  return {
    bucket,
    setBucket,
    buckets: SELECTABLE_STATS_BUCKETS,
    sort,
    onSortChange: (key) => setSort((current) => nextStakingSort(current, key)),
    rows: sortValidatorRows(projectValidatorRows(validators, delegations, bucket), sort).map(
      toValidatorDisplayRow,
    ),
  };
}

/** Staking Reward History：持久化排序 + 展示行 + CSV（按当前排序导出）。 */
export function useStakingRewardTable(rewards: readonly StakingRewardEntry[]): StakingTableSort<
  RewardSortKey,
  RewardSort
> & {
  readonly rows: ReadonlyArray<StakingRewardDisplayRow>;
  readonly csv: StakingCsvExport;
} {
  const [sort, setSort] = useStakingRewardSort();
  const sorted = sortStakingRewards(rewards, sort);
  return {
    sort,
    onSortChange: (key) => setSort((current) => nextStakingSort(current, key)),
    rows: sorted.map((row) => ({ ...row, amountText: formatHypeAmount(row.amountHype) })),
    csv: {
      fileName: STAKING_REWARD_CSV_FILE_NAME,
      build: (locale) => buildStakingRewardCsv(sorted, locale),
    },
  };
}

/** Staking Action History：持久化排序 + 展示行（含验证人标签）+ CSV（按当前排序导出）。 */
export function useStakingActionTable(
  actions: readonly StakingAction[],
  validators: readonly Validator[],
): StakingTableSort<ActionSortKey, ActionSort> & {
  readonly rows: ReadonlyArray<StakingActionDisplayRow>;
  readonly csv: StakingCsvExport;
} {
  const [sort, setSort] = useStakingActionSort();
  const sorted = sortStakingActions(actions, sort);
  const labelOf = validatorLabeler(validators);
  return {
    sort,
    onSortChange: (key) => setSort((current) => nextStakingSort(current, key)),
    rows: sorted.map((row) => ({
      ...row,
      amountText: formatHypeActionAmount(row.amountHype),
      validatorText: row.validator === null ? NO_VALUE : labelOf(row.validator),
    })),
    csv: {
      fileName: STAKING_ACTION_CSV_FILE_NAME,
      build: (locale) => buildStakingActionCsv(sorted, locale),
    },
  };
}
