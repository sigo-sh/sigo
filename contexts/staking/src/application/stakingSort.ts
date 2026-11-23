/**
 * 三张 staking 表的排序比较器(application service)。
 *
 * 放在内核而不是壳里,因为**比的是金融值**——stake / your stake / amount / commission 全走 BigNumber,
 * 壳里裸 `a - b` 会在大数与小数尾数上出错(金融算术硬规则)。
 * 缺省语义照抄官方:`N/A` 与 `-` 的行统一按哨兵 -1 参与排序,永远沉在有值行之后(desc)。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { StakingAction, StakingRewardEntry, Validator } from "../domain/Staking";
import { validatorStatus, type ValidatorStatus } from "../domain/validatorStatus";
import type { ValidatorRow } from "./stakingRows";

export type SortDirection = "asc" | "desc";

export interface TableSort<K extends string> {
  readonly key: K;
  readonly direction: SortDirection;
}

const MISSING = new BigNumber(-1);

function applyDirection(comparison: number, direction: SortDirection): number {
  return direction === "asc" ? comparison : -comparison;
}

function compareNumeric(a: BigNumber, b: BigNumber, direction: SortDirection): number {
  return applyDirection(a.comparedTo(b) ?? 0, direction);
}

/**
 * 文本比较口径照抄官方 `Oh`（2026-10-10 bundle 终审,见 SIGLA-1323 comment）:
 * 先 `toLowerCase()`,再用 JS `<`/`>` 比较(按 UTF-16 code unit),不走 `localeCompare`。
 * emoji 是代理对(0xD83C…),码位大于全部 ASCII,asc 时沉到末尾 —— 与 `localeCompare`
 * 按整理序排在前面不同,是本票 SIGLA-1323 要对齐的那条偏差。
 */
function compareText(a: string, b: string, direction: SortDirection): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  const comparison = left < right ? -1 : left > right ? 1 : 0;
  return applyDirection(comparison, direction);
}

// ── Validator Performance ────────────────────────────────────────────────────

export type ValidatorSortKey =
  "name" | "description" | "stake" | "yourStake" | "uptime" | "apr" | "status" | "commission";

export type ValidatorSort = TableSort<ValidatorSortKey>;

/**
 * 官方出厂默认 = **状态升序**(Active → Inactive → Offline),档内按 stake 升序。
 *
 * 2026-09-06 于 `app.hyperliquid-testnet.xyz/staking` 实测钉死：干净会话首屏 250 行
 * 与 `statusRank asc, stake asc` 全序逐行相等。
 * (原实现取「总质押 desc」,依据是 Stake 弹窗下拉的 `amount desc`,那是另一个控件的序。)
 *
 * ⚠️ 2026-09-06 实测记录的「该站 localStorage 无排序键,刷新即回落」已过期(SIGLA-1323,
 * 2026-10-10 bundle 终审)：官方当前版本把三张表排序持久化进
 * `hyperliquid.table_ordering` 的 `stakingValidatorPerformanceV2` 等子键,出厂默认
 * (此常量)只在**从未点过排序**时生效 —— 两件事不矛盾,出厂默认不变,但「无持久化」的
 * 旧结论已不成立,我方排序偏好见 `../headless/stores/stakingOrderingPreference.ts`。
 */
export const DEFAULT_VALIDATOR_SORT: ValidatorSort = { key: "status", direction: "asc" };

/**
 * 点同一列翻向,点新列换列并**从 asc 起**(两壳三张表共用)。
 *
 * 官方 `/staking` 三张表实测(2026-09-06):Name / Stake / Uptime / Status 首次点击一律升序。
 * 与 vaults 表的 desc-first 手感刻意不同 —— 本页的判官是官方 staking 页(ADR-0107 D3)。
 */
export function nextStakingSort<K extends string>(sort: TableSort<K>, key: K): TableSort<K> {
  const direction: SortDirection = sort.key === key && sort.direction === "asc" ? "desc" : "asc";
  return { key, direction };
}

const STATUS_RANK: Record<ValidatorStatus, number> = { active: 0, inactive: 1, offline: 2 };

/** 状态排序权重,照抄官方:Active 0 < Inactive 1 < Offline(jailed) 2。 */
export function validatorStatusRank(validator: Validator): number {
  return STATUS_RANK[validatorStatus(validator)];
}

export function sortValidatorRows(
  rows: readonly ValidatorRow[],
  sort: ValidatorSort,
): ValidatorRow[] {
  const { key, direction } = sort;
  return [...rows].sort((a, b) => {
    switch (key) {
      case "name":
        return compareText(a.validator.name, b.validator.name, direction);
      case "description":
        return compareText(a.validator.description, b.validator.description, direction);
      case "stake":
        return compareNumeric(
          safeBN(a.validator.stakeHype),
          safeBN(b.validator.stakeHype),
          direction,
        );
      case "commission":
        return compareNumeric(
          safeBN(a.validator.commissionPct),
          safeBN(b.validator.commissionPct),
          direction,
        );
      case "status": {
        // 二级键 stake **恒升序**,不跟随 direction 翻转(官方实测:status desc 时档内仍是升序)。
        const byStatus = applyDirection(
          validatorStatusRank(a.validator) - validatorStatusRank(b.validator),
          direction,
        );
        return byStatus !== 0
          ? byStatus
          : (safeBN(a.validator.stakeHype).comparedTo(safeBN(b.validator.stakeHype)) ?? 0);
      }
      case "yourStake":
        return compareNumeric(
          a.yourStakeHype === null ? MISSING : safeBN(a.yourStakeHype),
          b.yourStakeHype === null ? MISSING : safeBN(b.yourStakeHype),
          direction,
        );
      case "uptime":
        return compareNumeric(
          a.uptimePct === null ? MISSING : safeBN(a.uptimePct),
          b.uptimePct === null ? MISSING : safeBN(b.uptimePct),
          direction,
        );
      case "apr":
        return compareNumeric(
          a.aprPct === null ? MISSING : safeBN(a.aprPct),
          b.aprPct === null ? MISSING : safeBN(b.aprPct),
          direction,
        );
    }
  });
}

// ── Staking Reward History ───────────────────────────────────────────────────

export type RewardSortKey = "time" | "source" | "amount";
export type RewardSort = TableSort<RewardSortKey>;
export const DEFAULT_REWARD_SORT: RewardSort = { key: "time", direction: "desc" };

export function sortStakingRewards(
  rewards: readonly StakingRewardEntry[],
  sort: RewardSort,
): StakingRewardEntry[] {
  const { key, direction } = sort;
  return [...rewards].sort((a, b) => {
    switch (key) {
      case "time":
        return applyDirection(a.timeMs - b.timeMs, direction);
      case "source":
        return compareText(a.source, b.source, direction);
      case "amount":
        return compareNumeric(safeBN(a.amountHype), safeBN(b.amountHype), direction);
    }
  });
}

// ── Staking Action History ───────────────────────────────────────────────────

export type ActionSortKey = "time" | "action" | "validator" | "amount";
export type ActionSort = TableSort<ActionSortKey>;
export const DEFAULT_ACTION_SORT: ActionSort = { key: "time", direction: "desc" };

export function sortStakingActions(
  actions: readonly StakingAction[],
  sort: ActionSort,
): StakingAction[] {
  const { key, direction } = sort;
  return [...actions].sort((a, b) => {
    switch (key) {
      case "time":
        return applyDirection(a.timeMs - b.timeMs, direction);
      case "action":
        return compareText(a.kind, b.kind, direction);
      case "validator":
        return compareText(a.validator ?? "", b.validator ?? "", direction);
      case "amount":
        return compareNumeric(safeBN(a.amountHype), safeBN(b.amountHype), direction);
    }
  });
}
