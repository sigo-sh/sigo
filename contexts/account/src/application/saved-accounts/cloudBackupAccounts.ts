/**
 * 云备份元数据里归 account 的那一半（ADR-0183）：账户名与隐藏状态按地址取自已保存账户。
 * wallet 的开开关 / 补备份命令只收这份快照（`BackupAccountsSnapshot`），不认识已保存账户。React-free、零 IO。
 */
import { normalizeAddress } from "@sigla/shared-kernel";
import type { BackupAccountsSnapshot, CloudBackupQueueEntry } from "@sigla/wallet";
import { isBackupSecretEntry } from "@sigla/wallet/server";

import type { SavedAccount } from "../../domain/saved-accounts/savedAccount";

export function cloudBackupAccounts(accounts: readonly SavedAccount[]): BackupAccountsSnapshot {
  return {
    accountOf: (address) => {
      const target = normalizeAddress(address);
      const account = accounts.find((candidate) => normalizeAddress(candidate.address) === target);
      return account === undefined ? undefined : { name: account.nickname, hidden: account.hidden };
    },
  };
}

/**
 * 因静默上传没成而还不在云备份里的已保存账户数（SIGLA-1551，首页备份提醒的计数）：秘密还排在队列里的本地钱包名下的账户。只差元数据（改名 / 隐藏）没同步的不算——账户本身已在备份里。
 */
export function accountsAwaitingCloudBackup(
  pending: readonly CloudBackupQueueEntry[],
  accounts: readonly SavedAccount[],
): number {
  const secrets = new Set(
    pending.filter(isBackupSecretEntry).map((entry) => normalizeAddress(entry.vaultId)),
  );
  return accounts.filter((account) => secrets.has(normalizeAddress(account.source.vaultId))).length;
}
