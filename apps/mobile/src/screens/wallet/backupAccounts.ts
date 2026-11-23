// 云备份元数据里归 account 的那一半（ADR-0183）：封装时由壳从已保存账户列表现取（取的就是此刻的列表），交给 wallet 命令。
import { cloudBackupAccounts } from "@sigla/account/shell";
import type { BackupAccountsSnapshot } from "@sigla/wallet";

import { savedAccountRegistry } from "../../platform/auth/activeAccountStore";

export function backupAccountsSnapshot(): BackupAccountsSnapshot {
  return cloudBackupAccounts(savedAccountRegistry.snapshot().accounts);
}
