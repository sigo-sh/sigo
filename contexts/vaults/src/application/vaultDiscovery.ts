import { formatPercent, safeBN, withThousands } from "@sigla/shared-kernel";

import type {
  VaultDiscoveryItem,
  VaultPortfolioRange,
  VaultSnapshotByRange,
} from "../domain/Vault";

export const VAULT_DISCOVERY_PAGE_SIZE = 10;
export const VAULT_DISCOVERY_PAGE_SIZES = [5, 10, 25, 50] as const;
export const VAULT_USER_LEADER = "0x7a3f...e21c";

export const VAULT_DISCOVERY_FILTERS = ["leading", "deposited", "others", "closed"] as const;
export const VAULT_SORT_KEYS = [
  "vault",
  "leader",
  "apr",
  "tvl",
  "yourDeposit",
  "age",
  "snapshot",
] as const;

export type VaultDiscoveryFilter = (typeof VAULT_DISCOVERY_FILTERS)[number];
export type VaultAprTone = "positive" | "negative" | "neutral";
export type VaultSortDirection = "asc" | "desc";
export type VaultSortKey = (typeof VAULT_SORT_KEYS)[number];

export interface VaultSort {
  readonly key: VaultSortKey;
  readonly direction: VaultSortDirection;
  readonly range: VaultPortfolioRange;
}

/** 列表表头的排序状态（range 由快照范围偏好另给，见 {@link useVaultRangePreference}）。 */
export type VaultSortState = Pick<VaultSort, "key" | "direction">;

/** 列表默认过滤：Leading / Deposited / Others（Closed 默认不显示，镜像官方）。 */
export const VAULT_DEFAULT_FILTERS: readonly VaultDiscoveryFilter[] = [
  "leading",
  "deposited",
  "others",
];
export const VAULT_DEFAULT_SORT: VaultSortState = { key: "tvl", direction: "desc" };

export interface VaultDiscoveryQuery {
  readonly searchQuery: string;
  readonly activeFilters: readonly VaultDiscoveryFilter[];
  readonly userLeader?: string;
}

export interface VaultPagination<T> {
  readonly items: readonly T[];
  readonly pageIndex: number;
  readonly pageCount: number;
  readonly from: number;
  readonly to: number;
  readonly total: number;
}

/** 列表身份展示不借用过滤类别，closed vault 的 leader 仍可能是本人。 */
export function isVaultLeader(vault: VaultDiscoveryItem, userLeader: string | undefined): boolean {
  return userLeader !== undefined && vault.leader.toLowerCase() === userLeader.toLowerCase();
}

export function classifyVault(
  vault: VaultDiscoveryItem,
  userLeader: string = VAULT_USER_LEADER,
): VaultDiscoveryFilter {
  if (vault.status === "closed") return "closed";
  if (isVaultLeader(vault, userLeader)) return "leading";
  if (safeBN(vault.yourDepositUsd).gt(0)) return "deposited";
  return "others";
}

/** 勾选 / 取消一个过滤项；摘要始终按 Leading / Deposited / Others / Closed 排序。 */
export function toggleVaultFilter(
  filters: readonly VaultDiscoveryFilter[],
  filter: VaultDiscoveryFilter,
): readonly VaultDiscoveryFilter[] {
  return VAULT_DISCOVERY_FILTERS.filter((item) =>
    item === filter ? !filters.includes(item) : filters.includes(item),
  );
}

/** 点表头：换列从 asc 起；同列 asc ↔ desc 往返。 */
export function nextVaultSort(current: VaultSortState, key: VaultSortKey): VaultSortState {
  return {
    key,
    direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
  };
}

export function filterVaults(
  vaults: readonly VaultDiscoveryItem[],
  query: VaultDiscoveryQuery,
): readonly VaultDiscoveryItem[] {
  const activeFilters = new Set(query.activeFilters);
  const normalizedQuery = query.searchQuery.trim().toLowerCase();

  return vaults.filter((vault) => {
    if (!activeFilters.has(classifyVault(vault, query.userLeader))) return false;
    if (!normalizedQuery) return true;

    const searchable = `${vault.name} ${vault.symbol} ${vault.id} ${vault.leader}`.toLowerCase();
    return searchable.includes(normalizedQuery);
  });
}

function compareVaultValues(
  left: VaultDiscoveryItem,
  right: VaultDiscoveryItem,
  sort: VaultSort,
): number {
  switch (sort.key) {
    case "vault":
      return left.name.localeCompare(right.name);
    case "leader":
      return left.leader.localeCompare(right.leader);
    case "apr":
      return safeBN(left.aprPct).comparedTo(safeBN(right.aprPct)) ?? 0;
    case "tvl":
      return safeBN(left.tvlUsd).comparedTo(safeBN(right.tvlUsd)) ?? 0;
    case "yourDeposit":
      return safeBN(left.yourDepositUsd).comparedTo(safeBN(right.yourDepositUsd)) ?? 0;
    case "age":
      return left.ageDays - right.ageDays;
    case "snapshot": {
      const leftRange = vaultSnapshotForRange(left.snapshot, sort.range);
      const rightRange = vaultSnapshotForRange(right.snapshot, sort.range);
      const leftChange = safeBN(leftRange.at(-1)).minus(safeBN(leftRange[0]));
      const rightChange = safeBN(rightRange.at(-1)).minus(safeBN(rightRange[0]));
      return leftChange.comparedTo(rightChange) ?? 0;
    }
  }
}

export function sortVaults(
  vaults: readonly VaultDiscoveryItem[],
  sort: VaultSort,
): readonly VaultDiscoveryItem[] {
  const direction = sort.direction === "asc" ? 1 : -1;

  return [...vaults].sort((left, right) => {
    // 当前官方 Te 的实际排序：原始正权益恒先行（含显示为 0.00 的 dust），组内才按列和方向比较。
    const leftDeposited = safeBN(left.yourDepositUsd).gt(0);
    const rightDeposited = safeBN(right.yourDepositUsd).gt(0);
    if (leftDeposited !== rightDeposited) return leftDeposited ? -1 : 1;
    const comparison = compareVaultValues(left, right, sort);
    if (comparison !== 0) return comparison * direction;
    return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
  });
}

export function paginateVaults<T>(
  items: readonly T[],
  pageIndex: number,
  pageSize: number = VAULT_DISCOVERY_PAGE_SIZE,
): VaultPagination<T> {
  const total = items.length;
  const pageCount = total === 0 ? 1 : 1 + Math.trunc((total - 1) / pageSize);
  const clampedPageIndex = Math.min(Math.max(0, pageIndex), pageCount - 1);
  const start = clampedPageIndex * pageSize;
  const pageItems = items.slice(start, start + pageSize);

  return {
    items: pageItems,
    pageIndex: clampedPageIndex,
    pageCount,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, total),
    total,
  };
}

export function sumVaultTvlUsd(vaults: readonly VaultDiscoveryItem[]): string {
  return vaults.reduce((sum, vault) => sum.plus(safeBN(vault.tvlUsd)), safeBN(0)).toFixed();
}

export function sumVaultYourDepositUsd(vaults: readonly VaultDiscoveryItem[]): string {
  return vaults.reduce((sum, vault) => sum.plus(safeBN(vault.yourDepositUsd)), safeBN(0)).toFixed();
}

/**
 * vault 卡面 USD 展示。
 *
 * ⚠️ **不在 ADR-0132 四门的罩面内**：vault 卡面同时有 2dp 档与 **0dp 紧凑档**（`$12,345`），
 * 而四门固定 2dp、刻意不开位数参（决策 4）。故位数留在本函数——但 `decimals` **必填**：
 * ADR 禁的是「可选参数 + 默认值把语义决策藏起来」，显式传不是（同 `formatPercent` 的取舍）。
 * 方向与「镜像权威值」门同源（HALF_UP = `toFormat` 的 BigNumber 默认）——vault 数字是只读估值、
 * 不会被提交。**别改成显式传 `BigNumber.ROUND_HALF_UP`**：那会引入一处裸 rounding mode 命中闸，
 * 行为却分毫未变。
 */
export function formatVaultUsd(value: string, decimals: number): string {
  const amount = safeBN(value);
  const normalizedAmount = amount.decimalPlaces(decimals).isZero() ? safeBN(0) : amount;
  return `$${withThousands(normalizedAmount.toFixed(decimals))}`;
}

export function formatVaultApr(value: string): string {
  return `${withThousands(formatPercent(value, 2))}%`;
}

export function getVaultAprTone(value: string): VaultAprTone {
  const apr = safeBN(value);
  if (apr.gt(0)) return "positive";
  if (apr.lt(0)) return "negative";
  return "neutral";
}

/** 纯取档，不切片冒充——某 range 缺失即空（SIGLA-1295，沿用 SIGLA-568 口径）。 */
export function vaultSnapshotForRange(
  snapshot: VaultSnapshotByRange,
  range: VaultPortfolioRange,
): readonly string[] {
  return snapshot[range] ?? [];
}
