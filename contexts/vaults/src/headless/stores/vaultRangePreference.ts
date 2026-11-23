// 快照范围偏好：vault 列表与详情共用一份，取值是全部四档 `VaultPortfolioRange`（含 `day`/24h，
// SIGLA-1296 起列表与详情同构）。storage 由壳在启动期注入（web 注 localStorage；
// mobile 接入 Vaults 列表时注同步 kv-store），未注入或 storage 抛错时退化为本会话内存态，不阻断页面。
import { useSyncExternalStore } from "react";

import { VAULT_PORTFOLIO_RANGES, type VaultPortfolioRange } from "../../domain/Vault";
import { VAULT_RANGE_STORAGE_KEY } from "./vaultPreferenceKeys";
import { createVaultPreference } from "./vaultPreferenceStore";

const rangePreference = createVaultPreference<VaultPortfolioRange>(
  VAULT_RANGE_STORAGE_KEY,
  "month",
  (raw) => VAULT_PORTFOLIO_RANGES.find((range) => range === raw) ?? "month",
  (value) => value,
);

export function useVaultRangePreference(): readonly [
  VaultPortfolioRange,
  (range: VaultPortfolioRange) => void,
] {
  const range = useSyncExternalStore(
    rangePreference.subscribe,
    rangePreference.read,
    rangePreference.read,
  );
  return [range, rangePreference.set];
}
