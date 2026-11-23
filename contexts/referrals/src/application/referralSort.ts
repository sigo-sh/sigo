/**
 * 两张 referral 表的排序比较器（application service）。
 *
 * 比的是金融值（成交量 / 手续费 / 返佣）与地址文本，走 BigNumber + 文本比较——
 * 壳里裸 `a - b` 会在大数尾数上出错（金融算术硬规则）。
 */
import type BigNumber from "bignumber.js";

import type { LegacyRewardRow, ReferralRow } from "../domain/Referral";

export type SortDirection = "asc" | "desc";

export interface TableSort<K extends string> {
  readonly key: K;
  readonly direction: SortDirection;
}

function applyDirection(comparison: number, direction: SortDirection): number {
  return direction === "asc" ? comparison : -comparison;
}

function compareNumeric(a: BigNumber, b: BigNumber, direction: SortDirection): number {
  return applyDirection(a.comparedTo(b) ?? 0, direction);
}

function compareText(a: string, b: string, direction: SortDirection): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  const comparison = left < right ? -1 : left > right ? 1 : 0;
  return applyDirection(comparison, direction);
}

/** 点同一列翻向，点新列换列并从该列的默认方向起。 */
export function nextReferralSort<K extends string>(
  sort: TableSort<K>,
  key: K,
  defaultDirection: SortDirection = "desc",
): TableSort<K> {
  if (sort.key !== key) return { key, direction: defaultDirection };
  return { key, direction: sort.direction === "asc" ? "desc" : "asc" };
}

// ── Referrals 表 ──────────────────────────────────────────────────────────────

export type ReferralRowSortKey = "user" | "timeJoined" | "cumVlm" | "feesPaid" | "yourRewards";
export type ReferralRowSort = TableSort<ReferralRowSortKey>;

/** 官方默认：按成交量降序。 */
export const DEFAULT_REFERRAL_ROW_SORT: ReferralRowSort = { key: "cumVlm", direction: "desc" };

export function sortReferralRows(
  rows: readonly ReferralRow[],
  sort: ReferralRowSort,
): ReferralRow[] {
  const { key, direction } = sort;
  return [...rows].sort((a, b) => {
    switch (key) {
      case "user":
        return compareText(a.user, b.user, direction);
      case "timeJoined":
        return applyDirection(a.timeJoinedMs - b.timeJoinedMs, direction);
      case "cumVlm":
        return compareNumeric(a.cumVlm, b.cumVlm, direction);
      case "feesPaid":
        return compareNumeric(a.feesPaid, b.feesPaid, direction);
      case "yourRewards":
        return compareNumeric(a.yourRewards, b.yourRewards, direction);
    }
  });
}

// ── Legacy Reward History 表 ─────────────────────────────────────────────────

export type LegacyRewardRowSortKey =
  "time" | "yourVolume" | "yourReferralVolume" | "totalRewardsEarned";
export type LegacyRewardRowSort = TableSort<LegacyRewardRowSortKey>;

/** 历史行按时间降序（最近的在前），与 staking Reward History 同口径。 */
export const DEFAULT_LEGACY_REWARD_ROW_SORT: LegacyRewardRowSort = {
  key: "time",
  direction: "desc",
};

export function sortLegacyRewardRows(
  rows: readonly LegacyRewardRow[],
  sort: LegacyRewardRowSort,
): LegacyRewardRow[] {
  const { key, direction } = sort;
  return [...rows].sort((a, b) => {
    switch (key) {
      case "time":
        return applyDirection(a.timeMs - b.timeMs, direction);
      case "yourVolume":
        return compareNumeric(a.yourVolume, b.yourVolume, direction);
      case "yourReferralVolume":
        return compareNumeric(a.yourReferralVolume, b.yourReferralVolume, direction);
      case "totalRewardsEarned":
        return compareNumeric(a.totalRewardsEarned, b.totalRewardsEarned, direction);
    }
  });
}
