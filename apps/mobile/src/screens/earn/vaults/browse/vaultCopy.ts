// Vaults 列表的枚举 → 文案（过滤 / 快照范围 / 排序列）。词表取自 web `VaultsControls` / `VaultsTable`，
// 两处有意分叉：`Closed` 带 context（与仓位「已平仓」分开译），排序列 `Age`（web 列头是 `Age (days)`，
// 移动端行内已带 `d` 单位）。枚举本身归 `@sigla/vaults` 包根。
import { useLingui } from "@lingui/react/macro";

import type { VaultDiscoveryFilter, VaultPortfolioRange, VaultSortKey } from "@sigla/vaults";

/** 移动端可选的排序列（票面：APR / TVL / Your Deposit / Age）；web 表头另有 Vault / Leader / Snapshot。 */
export const VAULT_MOBILE_SORT_KEYS = [
  "apr",
  "tvl",
  "yourDeposit",
  "age",
] as const satisfies readonly VaultSortKey[];

export function useVaultFilterLabels(): Record<VaultDiscoveryFilter, string> {
  const { t } = useLingui();
  return {
    leading: t`Leading`,
    deposited: t`Deposited`,
    others: t`Others`,
    // 带 context：同一个 "Closed" 在仓位语境是「已平仓」，vault 状态是「已关闭」，两处译文不同。
    closed: t({ message: "Closed", context: "vault status" }),
  };
}

export function useVaultRangeLabels(): Record<VaultPortfolioRange, string> {
  const { t } = useLingui();
  return { day: t`24h`, week: t`7D`, month: t`30D`, allTime: t`All-time` };
}

/** 全部排序键都给文案：排序态的类型是包根 `VaultSortState`（键域含 web 独有列），不靠断言收窄。 */
export function useVaultSortLabels(): Record<VaultSortKey, string> {
  const { t } = useLingui();
  return {
    vault: t`Vault`,
    leader: t`Leader`,
    apr: t`APR`,
    tvl: t`TVL`,
    yourDeposit: t`Your Deposit`,
    age: t`Age`,
    snapshot: t`Snapshot`,
  };
}
