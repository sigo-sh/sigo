import { useSyncExternalStore, type SetStateAction } from "react";

import {
  nextVaultSort,
  toggleVaultFilter,
  VAULT_DEFAULT_FILTERS,
  VAULT_DEFAULT_SORT,
  VAULT_DISCOVERY_FILTERS,
  VAULT_SORT_KEYS,
  type VaultDiscoveryFilter,
  type VaultSortKey,
  type VaultSortState,
} from "../../application/vaultDiscovery";
import { VAULT_FILTER_STORAGE_KEY, VAULT_SORT_STORAGE_KEY } from "./vaultPreferenceKeys";
import { createVaultPreference } from "./vaultPreferenceStore";

function readSort(raw: string | null): VaultSortState {
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    if (typeof parsed === "object" && parsed !== null && "key" in parsed && "direction" in parsed) {
      const key = VAULT_SORT_KEYS.find((item) => item === parsed.key);
      if (key !== undefined && (parsed.direction === "asc" || parsed.direction === "desc")) {
        return { key, direction: parsed.direction };
      }
    }
  } catch {
    // 偏好不是金融权威数据，损坏值整份回默认。
  }
  return VAULT_DEFAULT_SORT;
}

const sortPreference = createVaultPreference(
  VAULT_SORT_STORAGE_KEY,
  VAULT_DEFAULT_SORT,
  readSort,
  (value) => JSON.stringify({ key: value.key, direction: value.direction }),
);

function readFilters(raw: string | null): readonly VaultDiscoveryFilter[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    if (
      Array.isArray(parsed) &&
      parsed.every((item: unknown) => VAULT_DISCOVERY_FILTERS.some((filter) => filter === item))
    ) {
      return VAULT_DISCOVERY_FILTERS.filter((filter) => parsed.includes(filter));
    }
  } catch {
    // 任一非法分类令整份偏好回默认，合法空选择仍保留。
  }
  return VAULT_DEFAULT_FILTERS;
}

const filterPreference = createVaultPreference(
  VAULT_FILTER_STORAGE_KEY,
  VAULT_DEFAULT_FILTERS,
  readFilters,
  JSON.stringify,
);

function setFilters(next: SetStateAction<readonly VaultDiscoveryFilter[]>): void {
  filterPreference.set((current) => {
    const selected = typeof next === "function" ? next(current) : next;
    return VAULT_DISCOVERY_FILTERS.filter((filter) => selected.includes(filter));
  });
}

/** 点表头：换列从 asc 起；同列 asc ↔ desc 往返。 */
function toggleSort(key: VaultSortKey): void {
  sortPreference.set((current) => nextVaultSort(current, key));
}

/** 勾选 / 取消一个过滤项；摘要始终按 Leading / Deposited / Others / Closed 排序。 */
function toggleFilter(filter: VaultDiscoveryFilter): void {
  setFilters((current) => toggleVaultFilter(current, filter));
}

/** `[排序, 直接设值, 点列头切换]`。 */
export function useVaultSortPreference(): readonly [
  VaultSortState,
  (next: SetStateAction<VaultSortState>) => void,
  (key: VaultSortKey) => void,
] {
  const sort = useSyncExternalStore(
    sortPreference.subscribe,
    sortPreference.read,
    sortPreference.read,
  );
  return [sort, sortPreference.set, toggleSort];
}

/** `[过滤项, 直接设值, 勾选 / 取消一项]`。 */
export function useVaultFilterPreference(): readonly [
  readonly VaultDiscoveryFilter[],
  (next: SetStateAction<readonly VaultDiscoveryFilter[]>) => void,
  (filter: VaultDiscoveryFilter) => void,
] {
  const filters = useSyncExternalStore(
    filterPreference.subscribe,
    filterPreference.read,
    filterPreference.read,
  );
  return [filters, setFilters, toggleFilter];
}
