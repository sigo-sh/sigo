// @sigla/wallet — 本地钱包 context。Published Language 见 ./CONTEXT.md、决策见 ADR-0177。
// 出口纪律（ADR-0323 §5）：`.` 门只发布类型与 headless hook（两壳消费；domain / application 纯 React-free）；
// 读谓词 / 计数的投影函数经 `/shell` 给两壳。`/server` 门（React-free）给 contexts/account
// 与 mobile 金库 / KV 适配器（port 失败契约、命令装配）；`/testing` 门放 fake 金库与内存仓储。
// 依赖方向 apps/mobile、account → wallet → shared-kernel：本包不 import 任何其他 context，不出现任何协议专名与下游用途词汇。

// 只发布读模型：改钱包一律经 application 命令（唯一编排点），不把聚合转移函数交给下游。
export type {
  BackupEvent,
  BackupState,
  DerivedAccount,
  DeriveRejection,
  ImportedKeyWallet,
  LocalWallet,
  LocalWalletKind,
  SeedWallet,
  StoredSeedWallet,
  WalletNameRejection,
} from "./domain/localWallet";
export type { SigningTier } from "./domain/signingTier";
export type { BackupPasswordCheckState } from "./domain/backupPassword";
export type { DeviceSecurityRejection, VaultSecurityLevel } from "./domain/deviceSecurity";

export type { KeyVaultErrorCode } from "./application/keyVaultError";
export type {
  BackupAccountRecord,
  BackupAccountState,
  BackupWalletRecord,
} from "./domain/backupMetadata";
export type {
  BatchRequester,
  BatchStep,
  BotAgentAttestation,
  BatchStepSignature,
  CctpDepositIntent,
  CloudBackupAvailability,
  CloudBackupEntry,
  CloudBackupEntryKind,
  CloudBackupFlushed,
  CloudBackupListing,
  CloudBackupProvider,
  CloudBackupQueueEntry,
  CloudBackupQueueRequest,
  CloudBackupReset,
  CloudBackupRestored,
  CloudBackupSettings,
  CloudBackupSyncState,
  CloudBackupUnavailableReason,
  DeviceSecurityPolicy,
  EvmTransactionRequest,
  Hex,
  KeyVault,
  LocalWalletRepository,
  RestoredBackupAccount,
  RestoredBackupWallet,
  SecretInputHandle,
  SignedEvmTransaction,
  TypedDataPayload,
  VaultKey,
  VaultKeyTier,
  VaultWalletCreated,
  VaultWalletImported,
} from "./application/ports";
export type {
  BackUpWalletResult,
  BackupAccountsSnapshot,
  BackupPasswordRejection,
  ChangeBackupPasswordResult,
  CloudBackupMode,
  CloudBackupPlanResult,
  CloudBackupSummary,
  CloudUnavailable,
  CreateWalletResult,
  DisableCloudBackupResult,
  DeleteAllWalletsResult,
  DeleteWalletResult,
  DeriveAccountResult,
  EnableCloudBackupResult,
  ImportWalletOptions,
  ImportWalletResult,
  ListCloudBackupsResult,
  LocalWalletCommands,
  LocalWalletCommandsDeps,
  CountCloudOnlyWalletsResult,
  ReconcileCloudBackupsResult,
  RecordBackupResult,
  RenameWalletResult,
  ResetBackupPasswordResult,
  RestoreCloudBackupsResult,
  RestoredWallet,
  SyncCloudBackupResult,
  VerifyBackupPasswordResult,
} from "./application/localWalletCommands";

// headless 读 hook（两壳共用；渲染与平台文案归壳）。
export { useVaultSecurityLevel } from "./headless/useVaultSecurityLevel";
export type { DerivedAccountDraft, WalletBackupStatus } from "./application/localWalletViews";
export type { LocalWalletView } from "./domain/localWalletView";
