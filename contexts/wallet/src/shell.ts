// `@sigla/wallet/shell`：两壳**非渲染代码**与纯投影专用门（ADR-0323 §5 追加裁定）。消费方：
// - apps/mobile 的密钥金库 / KV 适配器（实现 `KeyVault` / `LocalWalletRepository` port 的壳侧基础设施）——port 的失败契约
//   （码表、错误类）、空同步态、钱包名上限与存量补名迁移，以及命令装配。
// - 两壳渲染期 / 回调里纯参数入、纯值出的投影：备份状态、逐钱包读模型、派生账户草稿、云清单计数、备份口令复核到期。
// 无 React / zustand；要订阅数据的读 hook 走 `.` 门。
export { migrateWalletNames, WALLET_NAME_MAX_LENGTH } from "./domain/localWallet";
export { KEY_VAULT_ERROR_CODES, KeyVaultError } from "./application/keyVaultError";
export { CLOUD_BACKUP_SYNC_IDLE } from "./application/ports";
export { cloudBackupSummary, createLocalWalletCommands } from "./application/localWalletCommands";

// —— 本地钱包投影（入参还没读到时给兜底值）——
export { backupPasswordCheckDue } from "./domain/backupPassword";
export { localWalletViewOf } from "./domain/localWalletView";
export {
  cloudOnlyBackupCountOf,
  derivedAccountDraftOf,
  hasCloudBackedWallet,
  localWalletViewsOf,
  restorableBackupCountOf,
  walletAddressesOf,
  walletBackupStatusOf,
} from "./application/localWalletViews";
