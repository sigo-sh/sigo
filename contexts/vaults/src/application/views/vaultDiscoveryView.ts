/**
 * Vault 列表的展示投影：壳把 `useVaultDiscovery` 读回的行与本地筛选 / 排序 / 范围态传进来，
 * 拿过滤 / 排序后的展示行、TVL 汇总串与列表档位；分类 / 排序 / 格式化公式留在 application（ADR-0009）。
 */
import { safeBN } from "@sigla/shared-kernel";

import {
  VAULT_PORTFOLIO_RANGES,
  type VaultDiscoveryItem,
  type VaultPortfolioRange,
} from "../../domain/Vault";
import { formatVaultDepositor } from "../vaultDepositors";
import { formatVaultCompactUsd } from "../vaultDetail";
import {
  classifyVault,
  filterVaults,
  formatVaultApr,
  formatVaultUsd,
  getVaultAprTone,
  isVaultLeader,
  sortVaults,
  sumVaultTvlUsd,
  VAULT_DISCOVERY_FILTERS,
  VAULT_DISCOVERY_PAGE_SIZE,
  VAULT_DISCOVERY_PAGE_SIZES,
  VAULT_SORT_KEYS,
  vaultSnapshotForRange,
  type VaultAprTone,
  type VaultDiscoveryFilter,
  type VaultSortKey,
  type VaultSortState,
} from "../vaultDiscovery";

/** 列表一行：vault 本体 + 行内展示要的判别与已格式化串。 */
export interface VaultDiscoveryDisplayRow extends VaultDiscoveryItem {
  /** 当前查看者就是 leader（closed vault 也可能是本人；壳出 `You`）。 */
  readonly isViewerLeader: boolean;
  /** 过滤分类判为 leading（访客恒否）。 */
  readonly isLeading: boolean;
  /** 原始存款权益 > 0（含显示为 0.00 的 dust）。 */
  readonly hasDeposit: boolean;
  readonly aprTone: VaultAprTone;
  /** 所选范围的快照序列（某档缺失即空）。 */
  readonly snapshotValues: readonly string[];
  /** 迷你图涨跌色：按所选 range 自己的序列首尾变化判断，不借用 vault 固定的 APR（SIGLA-1295）。 */
  readonly snapshotTone: VaultAprTone;
  readonly text: {
    readonly apr: string;
    /** 2dp 档 TVL。 */
    readonly tvl: string;
    /** 紧凑档 TVL。 */
    readonly tvlCompact: string;
    readonly yourDeposit: string;
    /** leader 短地址（壳在 `isViewerLeader` 时改出 `You`）。 */
    readonly leader: string;
  };
}

export interface VaultDiscoveryListInput {
  readonly vaults: readonly VaultDiscoveryItem[] | undefined;
  /** 当前查看者地址；访客不传。 */
  readonly viewer: string | null | undefined;
  readonly searchQuery: string;
  readonly activeFilters: readonly VaultDiscoveryFilter[];
  readonly sort: VaultSortState;
  readonly range: VaultPortfolioRange;
}

export interface VaultDiscoveryList {
  readonly protocolVaults: readonly VaultDiscoveryItem[];
  /** User 区全部行（已排序，未分页）。 */
  readonly userVaults: readonly VaultDiscoveryItem[];
  /** 全部 vault（不受过滤影响）的 TVL 汇总，0dp 档。 */
  readonly totalTvlText: string;
}

function snapshotTone(values: readonly string[]): VaultAprTone {
  const first = values[0];
  const last = values.at(-1);
  if (first === undefined || last === undefined) return "neutral";
  return getVaultAprTone(safeBN(last).minus(safeBN(first)).toFixed());
}

function projectRow(
  vault: VaultDiscoveryItem,
  viewer: string | undefined,
  range: VaultPortfolioRange,
): VaultDiscoveryDisplayRow {
  const snapshotValues = vaultSnapshotForRange(vault.snapshot, range);
  return {
    ...vault,
    isViewerLeader: isVaultLeader(vault, viewer),
    isLeading: classifyVault(vault, viewer) === "leading",
    hasDeposit: safeBN(vault.yourDepositUsd).gt(0),
    aprTone: getVaultAprTone(vault.aprPct),
    snapshotValues,
    snapshotTone: snapshotTone(snapshotValues),
    text: {
      apr: formatVaultApr(vault.aprPct),
      tvl: formatVaultUsd(vault.tvlUsd, 2),
      tvlCompact: formatVaultCompactUsd(vault.tvlUsd, 2),
      yourDeposit: formatVaultUsd(vault.yourDepositUsd, 2),
      leader: formatVaultDepositor(vault.leader),
    },
  };
}

/** 列表两区：按搜索 / 过滤 / 排序（含快照范围）筛出并排好；查看者决定 Leading 分类。 */
export function vaultDiscoveryListOf(input: VaultDiscoveryListInput): VaultDiscoveryList {
  const vaults = input.vaults ?? [];
  const viewer = input.viewer ?? undefined;
  const visible = filterVaults(vaults, {
    searchQuery: input.searchQuery,
    activeFilters: input.activeFilters,
    ...(viewer ? { userLeader: viewer } : {}),
  });
  const section = (kind: VaultDiscoveryItem["kind"]) =>
    sortVaults(
      visible.filter((vault) => vault.kind === kind),
      { ...input.sort, range: input.range },
    );
  return {
    protocolVaults: section("protocol"),
    userVaults: section("user"),
    totalTvlText: formatVaultUsd(sumVaultTvlUsd(vaults), 0),
  };
}

/** 列表行投影成展示行（查看者决定 `You` / Leading，range 决定快照序列）。 */
export function vaultDiscoveryRowsOf(
  vaults: readonly VaultDiscoveryItem[],
  range: VaultPortfolioRange,
  viewer: string | null | undefined,
): readonly VaultDiscoveryDisplayRow[] {
  return vaults.map((vault) => projectRow(vault, viewer ?? undefined, range));
}

/** 单行版 {@link vaultDiscoveryRowsOf}（行组件内用）。 */
export function vaultDiscoveryRowOf(
  vault: VaultDiscoveryItem,
  range: VaultPortfolioRange,
  viewer: string | null | undefined,
): VaultDiscoveryDisplayRow {
  return projectRow(vault, viewer ?? undefined, range);
}

export interface VaultDiscoveryOptions {
  readonly filters: readonly VaultDiscoveryFilter[];
  readonly ranges: readonly VaultPortfolioRange[];
  readonly sortKeys: readonly VaultSortKey[];
  /** 默认每页条数（mobile「Load more」每次多露的条数同此）。 */
  readonly pageSize: number;
  readonly pageSizes: readonly number[];
}

/** 列表的过滤项 / 快照范围 / 排序列 / 分页档位（官方同序）。 */
export const VAULT_DISCOVERY_OPTIONS: VaultDiscoveryOptions = {
  filters: VAULT_DISCOVERY_FILTERS,
  ranges: VAULT_PORTFOLIO_RANGES,
  sortKeys: VAULT_SORT_KEYS,
  pageSize: VAULT_DISCOVERY_PAGE_SIZE,
  pageSizes: VAULT_DISCOVERY_PAGE_SIZES,
};
