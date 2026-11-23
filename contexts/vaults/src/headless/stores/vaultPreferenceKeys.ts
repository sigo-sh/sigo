// Vaults 三档偏好的持久化键：键名不出 context，壳的预取底座经 `bindVaultsPreferenceStorage` 的
// `preload` 拿到清单（mobile 冷启动预取，SIGLA-1323 漏键教训）。
export const VAULT_RANGE_STORAGE_KEY = "sigla.vaults.performance-range.v1";
export const VAULT_SORT_STORAGE_KEY = "sigla.vaults.sort.v1";
export const VAULT_FILTER_STORAGE_KEY = "sigla.vaults.filters.v1";

export const VAULT_PREFERENCE_STORAGE_KEYS: readonly string[] = [
  VAULT_RANGE_STORAGE_KEY,
  VAULT_SORT_STORAGE_KEY,
  VAULT_FILTER_STORAGE_KEY,
];
