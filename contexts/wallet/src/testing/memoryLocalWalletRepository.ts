// 内存版 `LocalWalletRepository`：按 vaultId upsert，`list()` 保持首次写入顺序。
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import {
  CLOUD_BACKUP_SYNC_IDLE,
  type CloudBackupSettings,
  type CloudBackupSyncState,
  type LocalWalletRepository,
} from "../application/ports";
import { migrateWalletNames, type LocalWallet } from "../domain/localWallet";

export interface MemoryLocalWalletRepository extends LocalWalletRepository {
  /** 同步快照，测试断言落盘内容用。 */
  snapshot(): readonly LocalWallet[];
}

export function createMemoryLocalWalletRepository(
  seed: readonly LocalWallet[] = [],
): MemoryLocalWalletRepository {
  const wallets = new Map<Address, LocalWallet>(seed.map((wallet) => [wallet.vaultId, wallet]));
  // 与真实仓储同口径：计数器从已有默认名的最大编号之后起
  let nextNumber = migrateWalletNames(seed).nextWalletNumber;
  let cloudBackup: CloudBackupSettings = { enabled: false, passwordVerifiedAt: undefined };
  let pendingDeletions: readonly Address[] = [];
  let sync: CloudBackupSyncState = CLOUD_BACKUP_SYNC_IDLE;
  return {
    cloudBackupSync: () => Promise.resolve(sync),
    saveCloudBackupSync(state) {
      sync = state;
      return Promise.resolve();
    },
    pendingCloudDeletions: () => Promise.resolve(pendingDeletions),
    savePendingCloudDeletions(vaultIds) {
      pendingDeletions = [...new Set(vaultIds.map(normalizeAddress))];
      return Promise.resolve();
    },
    cloudBackupSettings: () => Promise.resolve(cloudBackup),
    saveCloudBackupSettings(settings) {
      cloudBackup = settings;
      return Promise.resolve();
    },
    takeWalletNumber() {
      const number = nextNumber;
      nextNumber += 1;
      return Promise.resolve(number);
    },
    raiseWalletNumber(next) {
      nextNumber = Math.max(nextNumber, next);
      return Promise.resolve();
    },
    snapshot: () => [...wallets.values()],
    list: () => Promise.resolve([...wallets.values()]),
    save(wallet) {
      wallets.set(wallet.vaultId, wallet);
      return Promise.resolve();
    },
    remove(vaultId) {
      wallets.delete(normalizeAddress(vaultId));
      return Promise.resolve();
    },
  };
}
