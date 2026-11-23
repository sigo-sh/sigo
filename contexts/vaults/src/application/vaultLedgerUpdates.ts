/**
 * vault 详情 Deposits and Withdrawals 的行模型：vault 自身账本（编排决策 5）→ 去重、按时间倒序的行，
 * 账户价值变动由 `domain/calculators/vaultLedgerUpdateValue` 算好，壳只做格式化。Fee 列官方恒印 `--`
 * （SIGLA-1309），不收字段。
 */
import type BigNumber from "bignumber.js";

import { withThousands } from "@sigla/shared-kernel";

import { vaultLedgerUpdateValueChange } from "../domain/calculators/vaultLedgerUpdateValue";
import type { VaultHistoryRead } from "../domain/VaultAccountActivity";
import type { VaultLedgerUpdate, VaultLedgerUpdateKind } from "../domain/VaultLedgerUpdate";

export interface VaultLedgerUpdateRow {
  /** 行身份（同时是去重键）。 */
  readonly id: string;
  readonly time: number;
  /** L1 tx hash，Time 单元格链 explorer。 */
  readonly hash: string;
  readonly kind: VaultLedgerUpdateKind;
  /** 对本 vault 账户价值的带符号变动（USDC）。 */
  readonly valueChange: BigNumber;
  /** `valueChange` 的展示串（全精度 + 千分位 + `USDC`，见 {@link formatVaultLedgerUsdc}）。 */
  readonly valueChangeText: string;
}

/**
 * 记录身份：反向回看在窗口内翻页时从页尾时间本身续读，重叠行要去掉。同一 tx 可在同一账本里记多条
 * （不同 kind / 对手 vault），故 hash 之外带上 kind 与对手方。
 */
function ledgerUpdateIdentity(update: VaultLedgerUpdate): string {
  const counterparty =
    update.kind === "vaultWithdraw" ? `${update.vault}:${update.user}` : update.vault;
  return `${update.hash}:${String(update.time)}:${update.kind}:${counterparty}`;
}

export function projectVaultLedgerUpdates(
  read: VaultHistoryRead<VaultLedgerUpdate>,
): readonly VaultLedgerUpdateRow[] {
  const seen = new Set<string>();
  const rows: VaultLedgerUpdateRow[] = [];
  for (const update of read.rows) {
    const id = ledgerUpdateIdentity(update);
    if (seen.has(id)) continue;
    seen.add(id);
    const valueChange = vaultLedgerUpdateValueChange(update);
    rows.push({
      id,
      time: update.time,
      hash: update.hash,
      kind: update.kind,
      valueChange,
      valueChangeText: formatVaultLedgerUsdc(valueChange),
    });
  }
  // 就地 sort：rows 是本函数新建的数组（Hermes 不实现 toSorted）。
  return rows.sort((left, right) => right.time - left.time);
}

/**
 * 账本金额原值 + 千分位 + `USDC`（`14.303909 USDC` / `-2,400 USDC`）：官方 D&W 印 HL 账本 wire 全精度、
 * 去尾零，不做 2dp 舍入（FINDINGS `raw/dom2_deposits.json`）。纯展示镜像，不舍入，故不走 ADR-0132 四门。
 */
export function formatVaultLedgerUsdc(value: BigNumber): string {
  return `${withThousands(value.toFixed())} USDC`;
}
