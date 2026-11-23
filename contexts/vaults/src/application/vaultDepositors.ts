import { formatOfficialQuote, safeBN } from "@sigla/shared-kernel";

import type { VaultFollowerState } from "../domain/Vault";

/**
 * Depositors 展示上限：官方 vault 页只渲前 100 行、计数 `(100+)`、不翻页；HL `vaultDetails.followers` 本身
 * 也恒返回至多 100 条（含 `user: "Leader"` 一行），见 docs/spikes/hl-parent-vault-account-state/FINDINGS.md。
 */
export const VAULT_DEPOSITORS_DISPLAY_LIMIT = 100;

/** 存款人数文案：到达上限印 `100+`——HL 只给前 100 名，真实人数未知（tab 计数与统计卡共用）。 */
export function vaultDepositorCountLabel(count: number): string {
  return count >= VAULT_DEPOSITORS_DISPLAY_LIMIT
    ? `${String(VAULT_DEPOSITORS_DISPLAY_LIMIT)}+`
    : String(count);
}

/** Depositors 一行：存款人状态 + 各列展示串（官方口径，PnL 不带 `+`、不着色）。 */
export interface VaultDepositorRow extends VaultFollowerState {
  readonly text: {
    readonly depositor: string;
    readonly vaultAmount: string;
    readonly unrealizedPnl: string;
    readonly allTimePnl: string;
  };
}

export interface VaultDepositorsView {
  /** 按 Vault Amount（`vaultEquity`）降序，至多 {@link VAULT_DEPOSITORS_DISPLAY_LIMIT} 行。 */
  readonly rows: readonly VaultDepositorRow[];
  /** tab 计数文案（与行同源），见 {@link vaultDepositorCountLabel}。 */
  readonly countLabel: string;
}

/**
 * vault 详情 Depositors tab 的行模型。HL 返回顺序是乱的，官方前端按 Vault Amount 降序排（FINDINGS）；
 * 同额时保持 API 原序（`Array.prototype.sort` 稳定）。
 */
export function projectVaultDepositors(
  followers: readonly VaultFollowerState[],
): VaultDepositorsView {
  const rows = [...followers]
    .sort(
      (left, right) => safeBN(right.vaultEquityUsd).comparedTo(safeBN(left.vaultEquityUsd)) ?? 0,
    )
    .slice(0, VAULT_DEPOSITORS_DISPLAY_LIMIT)
    .map((follower) => ({
      ...follower,
      text: {
        depositor: formatVaultDepositor(follower.user),
        vaultAmount: formatVaultDepositorUsd(follower.vaultEquityUsd),
        unrealizedPnl: formatVaultDepositorUsd(follower.pnlUsd),
        allTimePnl: formatVaultDepositorUsd(follower.allTimePnlUsd),
      },
    }));
  return {
    rows,
    countLabel: vaultDepositorCountLabel(followers.length),
  };
}

/**
 * Depositors 的 USD 列（Vault Amount / Unrealized PNL / All-time PNL）：`$1,234.56`、负值 `-$0.19`（负号在 `$`
 * 前），不带 `+`；极小负值照官方印 `-$0.00`（官方 Depositors 实测，FINDINGS `raw/dom3_deposits_depositors.json`）。
 */
export function formatVaultDepositorUsd(value: string): string {
  const amount = safeBN(value);
  const abs = formatOfficialQuote(amount.abs());
  return amount.isNegative() ? `-$${abs}` : `$${abs}`;
}

/** Depositor 列：地址缩写 `0x8350...2855`（官方用三个 ASCII 点）；HL 字面量 `"Leader"` 原样。 */
export function formatVaultDepositor(user: string): string {
  if (!user.startsWith("0x") || user.length <= 13) return user;
  return `${user.slice(0, 6)}...${user.slice(-4)}`;
}
