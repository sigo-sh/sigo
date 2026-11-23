// 中枢读模型的装配：已保存账户 + 本地钱包元数据两个快照合成 `BackupOverview`（中枢屏与 Preferences 入口行共用）。
import { localWalletViewsOf } from "@sigla/wallet/shell";

import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { useLocalWallets } from "../../../platform/key-vault/localWallets";
import { buildBackupOverview, type BackupOverview } from "./backupOverview";

/** `undefined` = 钱包元数据还没读回（不猜安全与否）。 */
export function useBackupOverview(): BackupOverview | undefined {
  const { accounts } = useSavedAccounts();
  const wallets = localWalletViewsOf(useLocalWallets());
  return wallets === undefined ? undefined : buildBackupOverview({ accounts, wallets });
}
