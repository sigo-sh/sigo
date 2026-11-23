/**
 * vault 出入金对**记账 vault 自身**账户价值的带符号变动（USDC）与费用。
 *
 * 口径判官：docs/spikes/hl-parent-vault-account-state/FINDINGS.md「Deposits and Withdrawals」+
 * `raw/dom3_deposits_depositors.json`（2026-10-05 官方实测：Enjoyooor V3 提款行印 `-125,074.47 USDC` =
 * requestedUsd，不是 netWithdrawnUsd 122,845.18；Vault Distribution 印 `-981,171.089997 USDC`）。
 * 方向以记账地址为视角：
 * - `vaultCreate` / 别人存入本 vault 的 `vaultDeposit`：+usdc（`vaultCreate` 在官方 UI 25 行窗口外，未观测到）；
 * - 本 vault 往别的 vault 存（Parent → Component 的 `vaultDeposit`，`vault` ≠ 记账地址）：−usdc（官方 30 行
 *   窗口未覆盖到，按记账视角推定）；
 * - 别人从本 vault 提（`vaultWithdraw`，`vault` = 记账地址）：−requestedUsd（提款人申请额整笔出账，
 *   leader 佣金 / 平仓成本是在出账额里扣给 leader / 市场的，不回到 vault）；
 * - 本 vault 从别的 vault 提回（Component → Parent，`user` = 记账地址）：+netWithdrawnUsd（实到账）；
 * - `vaultDistribution`：−usdc（vault 资金派发给存款人）。
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { VaultLedgerUpdate } from "../VaultLedgerUpdate";

function sameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function vaultLedgerUpdateValueChange(update: VaultLedgerUpdate): BigNumber {
  switch (update.kind) {
    case "vaultCreate":
      return safeBN(update.usdc);
    case "vaultDeposit":
      return sameAddress(update.vault, update.address)
        ? safeBN(update.usdc)
        : safeBN(update.usdc).negated();
    case "vaultWithdraw":
      return sameAddress(update.vault, update.address)
        ? safeBN(update.requestedUsd).negated()
        : safeBN(update.netWithdrawnUsd);
    case "vaultDistribution":
      return safeBN(update.usdc).negated();
  }
}
