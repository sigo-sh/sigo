/**
 * 本地钱包 application 命令（ADR-0177 决策 6）——创建 / 导入 / 派生 / 备份记录 / 移除账户 / 删除钱包的唯一编排点。React-free。
 *
 * - 业务拒绝（设备安全门不过、删钱包前没过备份检查、派生到上限……）以 `{ ok: false, reason }` 返回，壳据此引导；
 *   金库自身的失败（用户取消认证、存储错误……）以 `KeyVaultError` 原样抛出。
 * - 设备安全门：锁屏密码在调金库**之前**预判（可引导、不弹任何认证面）；硬件级别由金库判（Debug 模拟器放行等构建档规则
 *   只在原生侧），金库抛的两个安全门错误码在这里收敛成同名业务拒绝。
 * - 命令串行执行：两个并发派生不会算出同一个索引，删除钱包期间不会插进一次派生。
 * - 不知道账户来源 / 已保存账户 / 静默档 key 的用途——那些归 account；本层返回地址，由 account 编排它那一侧。
 * - 云备份（ADR-0183）：App 级开关一份，备份密钥的生成 / 封装 / 打开 / 搬运全在原生；本层组元数据（派生索引 + 调用方带入的
 *   账户名与隐藏状态）、把云端失败收敛成业务拒绝、按云端清单回退备份状态。清单读失败（离线 / 缺授权）一律不回退——
 *   「读不到」不是「没有」。
 * - 静默入备份（ADR-0183 决策 3 / 4）：开关开着时新建 / 导入的秘密由原生当场封进本机待上传队列；元数据由
 *   `syncCloudBackup` 按指纹差重封排队，再上传整个队列——全程不读秘密、不弹认证。上传成功才记云备份腿（收款硬门只认结果）。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel/server";

import {
  backupMirror,
  backupWalletRecord,
  diffBackupMirror,
  type BackupAccountState,
} from "../domain/backupMetadata";
import type { DeviceSecurityRejection } from "../domain/deviceSecurity";
import {
  absorbImport,
  addDerivedAccount,
  adoptRestoredBackup,
  defaultWalletName,
  defaultWalletNumberOf,
  deletionCleared,
  deriveRejection,
  hasCloudBackup,
  newImportedKeyWallet,
  newSeedWallet,
  nextDerivationIndex,
  parseWalletName,
  recordBackupEvent,
  renameSeedWallet,
  walletAddresses,
  walletContaining,
  type BackupEvent,
  type DerivedAccount,
  type DeriveRejection,
  type LocalWallet,
  type LocalWalletKind,
  type SeedWallet,
  type WalletNameRejection,
} from "../domain/localWallet";
import { KeyVaultError } from "./keyVaultError";
import {
  CLOUD_BACKUP_SYNC_IDLE,
  type CloudBackupListing,
  type CloudBackupQueueEntry,
  type CloudBackupReset,
  type CloudBackupRestored,
  type CloudBackupSettings,
  type CloudBackupSyncState,
  type CloudBackupUnavailableReason,
  type DeviceSecurityPolicy,
  type KeyVault,
  type LocalWalletRepository,
  type RestoredBackupAccount,
  type SecretInputHandle,
  type VaultWalletImported,
} from "./ports";

export interface LocalWalletCommandsDeps {
  readonly keyVault: KeyVault;
  readonly repository: LocalWalletRepository;
  readonly deviceSecurity: DeviceSecurityPolicy;
  readonly now?: () => number;
}

type Rejected<R extends string> = { readonly ok: false; readonly reason: R };

/** 导入时可选填的钱包名；`undefined` / 空白 = 用默认名「Recovery phrase N」。 */
export interface ImportWalletOptions {
  readonly walletName?: string;
}

export type CreateWalletResult =
  | {
      readonly ok: true;
      readonly wallet: SeedWallet;
      readonly address: Address;
      /**
       * 开关开着：秘密已封进待上传队列，壳不再带进备份选择（ADR-0183 决策 3）；钱包仍是 `unbacked`、收款仍锁，直到
       * `syncCloudBackup` 传上去。
       */
      readonly backupQueued: boolean;
    }
  | Rejected<DeviceSecurityRejection>;

export type ImportWalletResult =
  | {
      readonly ok: true;
      /** `existing` = 该地址已属于本机某个本地钱包：原样返回、元数据不动（壳提示「已在列表」并切过去）。 */
      readonly outcome: "imported" | "existing";
      readonly wallet: LocalWallet;
      readonly address: Address;
      /** 同 `CreateWalletResult`：秘密已封进待上传队列（`existing` 恒 false——金库里本就有）。 */
      readonly backupQueued: boolean;
    }
  /** `invalidName`：填了钱包名但超过 24 字——在碰金库之前就拒，不弹任何认证。 */
  | Rejected<DeviceSecurityRejection | WalletNameRejection>;

export type RenameWalletResult =
  | { readonly ok: true; readonly wallet: SeedWallet }
  /** `notSeedWallet`：导入私钥无钱包名（展示用其账户名）。 */
  | Rejected<"unknownWallet" | "notSeedWallet" | WalletNameRejection>;

export type DeriveAccountResult =
  | {
      readonly ok: true;
      readonly wallet: SeedWallet;
      readonly account: DerivedAccount;
      /** 建号确认面已为新地址签发登录预授权（ADR-0362）；走普通派生 / 金库没有该能力 / 非新号 ⇒ false。 */
      readonly signInAuthorized: boolean;
    }
  | Rejected<"unknownWallet" | "notSeedWallet" | DeriveRejection>;

export type RecordBackupResult =
  { readonly ok: true; readonly wallet: LocalWallet } | Rejected<"unknownWallet">;

export type DeleteAllWalletsResult = {
  readonly ok: true;
  /** 本次清掉元数据的钱包（account 据此对账；账户列表整体清空另由 account 编排）。 */
  readonly removedVaultIds: readonly Address[];
};

export type DeleteWalletResult =
  | {
      readonly ok: true;
      /** 本次从金库删掉的账户地址（account 据此移除对应的已保存账户）。 */
      readonly removedAddresses: readonly Address[];
      /**
       * 云端那两个文件（秘密 + 元数据，ADR-0183 决策 8）：`deleted` = 已删（或本就不在）· `pending` = 本机已删、云端没删成
       * （离线 / 没登录云账户），记进待删队列，下次核对 / 恢复前补删。开关关着也删——重置后重新导入的助记词，云端可能还留着
       * 重置前那套备份里的文件，留着会让恢复把它带回来。
       */
      readonly cloudBackup: "deleted" | "pending";
    }
  /**
   * `backupCheckRequired`：删除前 `DELETE_BACKUP_CHECK_WINDOW_MS` 内没过手抄抽查（含从未备份）。壳据此先带人走一遍
   * 展示 + 抽查（`recordManualBackupVerified`），再回来删。
   */
  | Rejected<"unknownWallet" | "backupCheckRequired">;

/** 云备份落点不可用（没登录云账户 / 不支持 / 需授权）：壳据 `unavailable` 引导。 */
export interface CloudUnavailable {
  readonly ok: false;
  readonly reason: "cloudUnavailable";
  readonly unavailable: CloudBackupUnavailableReason;
}

/** 云端读写失败（离线 / 超时）：可重试，状态不动。 */
type CloudUnreachable = Rejected<"cloudUnreachable">;

/**
 * 开开关的形态：`setup` = 云端没有密钥文件，设一个新备份密码（「设定 + 确认」两框）；`join` = 云端已有一套备份
 * （别的设备开过 / 重置前开过），输入它的密码加入、沿用同一对备份密钥（单框）。
 */
export type CloudBackupMode = "setup" | "join";

export type CloudBackupPlanResult =
  | {
      readonly ok: true;
      readonly mode: CloudBackupMode;
      /** 打开时会一起上传的本机本地钱包数。 */
      readonly localWallets: number;
    }
  | CloudUnavailable
  | CloudUnreachable;

/** 封装元数据时由调用方（account）带入的账户侧状态：按地址查账户名 / 隐藏。 */
export interface BackupAccountsSnapshot {
  readonly accountOf: (address: Address) => BackupAccountState | undefined;
}

export type EnableCloudBackupResult =
  | {
      readonly ok: true;
      /** 沿用了云端既有的那套备份（`join`）。 */
      readonly joined: boolean;
      /** 随这次打开上传、已记云备份腿的本地钱包。 */
      readonly wallets: readonly LocalWallet[];
    }
  /**
   * `weakPassword`：新密码不满足策略（≥ 9 字符 + zxcvbn ≥ 3），什么都没封、没弹认证 ·
   * `wrongPassword`：加入既有备份时密码不对（错误密码与篡改同一个错，无 oracle），什么都没封。
   */
  | Rejected<"weakPassword" | "wrongPassword">
  | CloudUnavailable
  | CloudUnreachable;

export type BackUpWalletResult =
  | { readonly ok: true; readonly wallet: LocalWallet }
  /** `cloudBackupOff`：开关没开（本机没有备份密钥），走打开开关的流程。 */
  | Rejected<"unknownWallet" | "cloudBackupOff">
  | CloudUnavailable
  | CloudUnreachable;

export type DisableCloudBackupResult =
  | {
      readonly ok: true;
      /** 随这次关闭失去云备份腿、备份状态已回退的钱包（只有云 ⇒ 未备份，另有手抄 ⇒ 手抄态）。 */
      readonly wallets: readonly LocalWallet[];
    }
  | CloudUnavailable
  | CloudUnreachable;

/**
 * 密码命令共有的拒绝：`cloudBackupOff` = 开关没开（或记着开、本机备份密钥却不在）· `wrongPassword` = 密码不对（错误密码、
 * 篡改、被换成别的一套密钥文件不区分，无 oracle）· `backupNotFound` = 云端密钥文件不在了 · `backupUnsupported` = 密钥文件
 * 格式不认识。
 */
export type BackupPasswordRejection =
  | Rejected<"cloudBackupOff" | "wrongPassword" | "backupNotFound" | "backupUnsupported">
  | CloudUnavailable
  | CloudUnreachable;

export type VerifyBackupPasswordResult = { readonly ok: true } | BackupPasswordRejection;

export type ChangeBackupPasswordResult =
  | { readonly ok: true }
  /** `weakPassword`：新密码不满足策略，密钥文件不动。 */
  | BackupPasswordRejection
  | Rejected<"weakPassword">;

export type ResetBackupPasswordResult =
  | {
      readonly ok: true;
      /** 随这次重置重新上传、已记云备份腿的本地钱包。 */
      readonly wallets: readonly LocalWallet[];
      /** 删掉的、仅云端有且新密码解不开的旧条目数。 */
      readonly removedEntries: number;
    }
  /** `weakPassword`：新密码不满足策略，没弹认证、什么都没写。 */
  | Rejected<"weakPassword">
  | CloudUnavailable
  | CloudUnreachable;

export type SyncCloudBackupResult =
  | {
      readonly ok: true;
      /** 本次上传后**新**有了云备份腿的钱包（壳据此提示「Added to iCloud backup」）。 */
      readonly backedUp: readonly LocalWallet[];
      /** 仍在待上传队列里的条目（没传成，下次回前台 / 网络恢复再传）。 */
      readonly pending: readonly CloudBackupQueueEntry[];
      /** 队列连续 `CLOUD_SYNC_STALLED_AFTER_MS` 以上没清空（持续失败，壳据此亮首页提醒）。 */
      readonly stalled: boolean;
    }
  /** 开关关着（或记着开、本机备份密钥却不在）：什么都不传。 */
  | Rejected<"cloudBackupOff">;

/**
 * 队列多久没清空算「持续失败」。按时长而不是次数：一次新建会因钱包与账户先后变化连着触发两轮同步，按次数会在一秒内就报
 * 持续失败；1 分钟之后的那次同步（回前台 / 网络恢复 / 再有改动）仍没传上去才亮提醒。
 */
export const CLOUD_SYNC_STALLED_AFTER_MS = 60_000;

/** 队列条目是不是某个本地钱包的秘密（助记词 / 私钥）——秘密传上去才算这个钱包进了云备份。 */
export function isBackupSecretEntry(entry: CloudBackupQueueEntry): boolean {
  return !entry.removal && (entry.kind === "seed" || entry.kind === "importedKey");
}

/** 开关记着开、本机却没有备份密钥（Keychain / Keystore 被系统清过）：按「没开」处理，等用户重新打开。 */
function isMissingBackupKeys(error: unknown): boolean {
  return (
    error instanceof KeyVaultError &&
    error.code === "ERR_VAULT_KEY_NOT_FOUND" &&
    error.detail === "BackupKeys"
  );
}

export type ListCloudBackupsResult =
  { readonly ok: true; readonly listing: CloudBackupListing } | CloudUnavailable | CloudUnreachable;

export type ReconcileCloudBackupsResult =
  /** `lost` = 本次核对发现云端条目已不在、备份状态已回退的钱包。 */
  | { readonly ok: true; readonly lost: readonly LocalWallet[] }
  | CloudUnavailable
  | CloudUnreachable;

export type CountCloudOnlyWalletsResult =
  /** `count` = 云端有秘密条目、本机金库没有的本地钱包数（SIGLA-2077：Add account 页「Restore from iCloud」的条件与副标题）。 */
  { readonly ok: true; readonly count: number } | CloudUnavailable | CloudUnreachable;

/** 恢复出的一个本地钱包：元数据已新建或补挂，账户带备份里的账户名与隐藏状态（入列归 account）。 */
export interface RestoredWallet {
  /** `existing` = 本机已有这个钱包（金库不覆盖，元数据补挂恢复出的账户）。 */
  readonly outcome: "restored" | "existing";
  readonly wallet: LocalWallet;
  readonly accounts: readonly RestoredBackupAccount[];
}

export type RestoreCloudBackupsResult =
  | {
      readonly ok: true;
      readonly wallets: readonly RestoredWallet[];
      /** 验签 / 解封没过（伪造 / 篡改）而跳过的条目数。 */
      readonly rejectedEntries: number;
    }
  /**
   * `decryptionFailed`：密码错误或密钥文件被篡改（不区分，无 oracle）· `backupNotFound`：云端没有可恢复的备份（无密钥文件）·
   * `backupUnsupported`：密钥文件格式不认识（更新版本 App 封的 / 损坏）。
   */
  | Rejected<DeviceSecurityRejection | "decryptionFailed" | "backupNotFound" | "backupUnsupported">
  | CloudUnavailable
  | CloudUnreachable;

export interface LocalWalletCommands {
  /** 新建助记词钱包。成功后壳必须立即带进备份流程（资金入口硬门）。 */
  create(): Promise<CreateWalletResult>;
  /**
   * 导入助记词（句柄来自原生输入 view）。用户本就持有这份助记词 ⇒ 记 `manualVerified`。
   * 新建钱包默认「Recovery phrase N」（`options.walletName` 可选覆盖）；已在本机的助记词不改名。
   */
  importMnemonic(
    handle: SecretInputHandle,
    options?: ImportWalletOptions,
  ): Promise<ImportWalletResult>;
  /** 导入私钥。本机可能是唯一副本 ⇒ 记 `unbacked`，同受备份门。 */
  importPrivateKey(handle: SecretInputHandle): Promise<ImportWalletResult>;
  /** 给 seed 钱包改名（≤ 24 字，首尾空白去掉）。 */
  renameWallet(vaultId: Address, name: string): Promise<RenameWalletResult>;
  /**
   * 从 seed 派生下一个账户（最小未占用索引）。`withSignIn` 且金库提供 `deriveAccountWithSignIn` 时走建号确认面并带回
   * `signInAuthorized`；否则退回普通派生（`signInAuthorized` 恒 false）。
   */
  deriveAccount(
    vaultId: Address,
    options?: { readonly withSignIn?: boolean },
  ): Promise<DeriveAccountResult>;
  /** 原生 view 里的手抄抽查校验通过。同时作为删除钱包的前置备份检查（时效内有效）。 */
  recordManualBackupVerified(vaultId: Address): Promise<RecordBackupResult>;
  /**
   * 删除钱包：前置备份检查——本次删除前时效内必须刚过一次手抄抽查（元数据里的「已备份」不算数）；
   * 过一次 user presence 销毁全部挂着的确认档 key + seed，再删元数据。用户取消认证 ⇒ 什么都不变。
   * 随后删它的云文件（留着会让恢复把删掉的钱包带回来；开关关着时不拉起云端授权面）；云端没删成不回滚本机删除。
   */
  deleteWallet(vaultId: Address): Promise<DeleteWalletResult>;
  /**
   * 重置钱包（ADR-0181 决策 3）：**无备份前置检查**（重置页已逐项列出可找回性、用户已勾选知情）；一次 user presence 清空金库
   * 全部条目（含 agent key 与本机备份密钥），再清全部钱包元数据、云备份开关置关。钱包名编号计数器保留（云备份里还有旧名字，
   * 编号不回头）。云备份文件不删（ADR-0183 决策 8：重置后可凭备份密码恢复）。用户取消认证 ⇒ 什么都不变。
   */
  deleteAllWallets(): Promise<DeleteAllWalletsResult>;
  /** 云备份开关的本机状态。 */
  cloudBackupSettings(): Promise<CloudBackupSettings>;
  /** 开开关的形态（设定 / 加入）与会一起上传的本地钱包数。读云端清单，可能拉起云端授权面。 */
  cloudBackupPlan(): Promise<CloudBackupPlanResult>;
  /**
   * 打开 App 级云备份开关（ADR-0183 决策 1）：`setup` 设新密码、生成备份密钥；`join` 用既有备份的密码加入。本机全部本地钱包
   * （秘密 + 元数据，账户名与隐藏状态由 `accounts` 带入）一次上传，过**一次** user presence；成功后每个钱包记一条
   * 云备份腿、开关置开、记一次密码验证。句柄由本命令释放。用户取消认证 ⇒ `KeyVaultError` 原样抛出、什么都不变。
   */
  enableCloudBackup(
    password: SecretInputHandle,
    accounts: BackupAccountsSnapshot,
  ): Promise<EnableCloudBackupResult>;
  /**
   * 开关开着时把一个本地钱包补进备份（新建 / 导入后的那一个，或核对后回退了的）：一次 user presence、不要密码，成功记云备份腿。
   */
  backUpWalletToCloud(
    vaultId: Address,
    accountOf: BackupAccountsSnapshot["accountOf"],
  ): Promise<BackUpWalletResult>;
  /**
   * 一次密码恢复云端全部（ADR-0183 决策 6）：秘密与派生账户落金库，元数据新建或补挂（助记词名随备份回来，他机的
   * 「Recovery phrase N」把本机计数器抬过去），每个钱包记云备份腿，开关置开、记一次密码验证。伪造 / 篡改的条目跳过并计数。
   * 设备安全门同导入。句柄由本命令释放。
   */
  restoreCloudBackups(password: SecretInputHandle): Promise<RestoreCloudBackupsResult>;
  /**
   * 关闭 App 级云备份开关（ADR-0183 决策 1）：删云端全部备份文件与本机备份密钥，每个有云备份腿的钱包回退
   * （`cloudBackupLost`：只有云 ⇒ 未备份、收款硬门随之生效；另有手抄 ⇒ 手抄态），开关置关、密码验证时间清掉。
   * 「关闭会让哪些条目变为未备份」的二次确认归壳（据 `backupStateWithoutCloud` 列出）。云端失败 ⇒ 业务拒绝，开关仍开、本机
   * 备份密钥仍在（可重试）；云端可能已删掉一部分条目（密钥文件最后删，那套备份仍打得开），备份状态由下次核对如实回退。
   */
  disableCloudBackup(): Promise<DisableCloudBackupResult>;
  /**
   * 验证备份密码（ADR-0183 决策 5）：解开云端密钥文件、核对是本机这套；成功刷新「上次验证时间」（满 90 天亮提醒点，
   * `backupPasswordCheckDue`）。不读秘密、不弹认证、不写云端。句柄由本命令释放。
   */
  verifyBackupPassword(password: SecretInputHandle): Promise<VerifyBackupPasswordResult>;
  /**
   * 修改备份密码：用新密码重封密钥文件，条目不动（别的设备照常可用）；成功同样刷新验证时间。两个句柄由本命令释放。
   */
  changeBackupPassword(
    current: SecretInputHandle,
    next: SecretInputHandle,
  ): Promise<ChangeBackupPasswordResult>;
  /**
   * 忘记密码重置：新的一套备份密钥，**一次** user presence 把本机全部本地钱包（`accounts` 带入账户名与隐藏状态）
   * 重封上传，**先覆盖、后删**仅云端有且解不开的旧文件；开关关着（加入既有备份时忘了密码）也可用。成功后每个钱包记云备份腿、
   * 开关置开、记一次密码验证、同步基线 = 这一刻。用户取消认证 ⇒ `KeyVaultError` 原样抛出；上传中断 ⇒ `cloudUnreachable`——
   * 两者云端都一个文件不先删、旧密钥文件仍在。句柄由本命令释放。
   */
  resetBackupPassword(
    password: SecretInputHandle,
    accounts: BackupAccountsSnapshot,
  ): Promise<ResetBackupPasswordResult>;
  /**
   * 静默同步（ADR-0183 决策 3 / 4）：开关开着时，把相对上次变了的元数据（派生 / 改名 / 隐藏 / 改账户名，`accounts` 带入
   * 账户侧状态）排进待上传队列，再上传整个队列（含新建 / 导入时封好的秘密）。不读秘密、
   * 不弹认证。秘密传上去的钱包记云备份腿；没传成的留在队列，连续失败报 `stalled`。顺带补删待删的云文件。
   */
  syncCloudBackup(accounts: BackupAccountsSnapshot): Promise<SyncCloudBackupResult>;
  /** 释放没交给命令的密码句柄（调用方在碰金库之前就拒了时用；交给命令的由命令释放）。 */
  discardPassword(handle: SecretInputHandle): Promise<void>;
  /** 云端清单（恢复入口用；可能拉起云端授权面）。 */
  listCloudBackups(): Promise<ListCloudBackupsResult>;
  /**
   * 后台核对云端清单：记着有云备份、云端却没有它的秘密条目（或整套备份的密钥文件已不在）的钱包回退备份状态
   * （`cloudBackupLost`）。清单读到了就顺带补删待删的云文件。不拉起任何授权面。
   */
  reconcileCloudBackups(): Promise<ReconcileCloudBackupsResult>;
  /**
   * 云端有、本机没有的已备份本地钱包数（读明文头，不弹任何授权面、不要密码）。没有密钥文件 ⇒ 0。
   * 明文头不可信，真实可恢复数以恢复结果为准。
   */
  countCloudOnlyWallets(): Promise<CountCloudOnlyWalletsResult>;
  wallets(): Promise<readonly LocalWallet[]>;
  /** 按任一账户地址找所属本地钱包。 */
  walletOf(address: Address): Promise<LocalWallet | undefined>;
}

function securityRejectionOf(error: unknown): DeviceSecurityRejection | undefined {
  if (!(error instanceof KeyVaultError)) return undefined;
  if (error.code === "ERR_VAULT_DEVICE_NOT_SECURE") return "deviceNotSecure";
  if (error.code === "ERR_VAULT_SECURITY_LEVEL_REFUSED") return "securityLevelRefused";
  return undefined;
}

/** 云端失败 → 业务拒绝；不是云端失败的原样返回 undefined（调用方继续抛）。 */
function cloudRejectionOf(error: unknown): CloudUnavailable | CloudUnreachable | undefined {
  if (!(error instanceof KeyVaultError)) return undefined;
  if (error.code === "ERR_VAULT_CLOUD_IO") return { ok: false, reason: "cloudUnreachable" };
  if (error.code !== "ERR_VAULT_CLOUD_UNAVAILABLE") return undefined;
  const unavailable: CloudBackupUnavailableReason =
    error.detail === "NoAccount"
      ? "noAccount"
      : error.detail === "AuthRequired"
        ? "authRequired"
        : "unsupported";
  return { ok: false, reason: "cloudUnavailable", unavailable };
}

const BACKUP_FILE_REJECTIONS = {
  ERR_VAULT_DECRYPTION_FAILED: "decryptionFailed",
  ERR_VAULT_BACKUP_NOT_FOUND: "backupNotFound",
  ERR_VAULT_BACKUP_UNSUPPORTED: "backupUnsupported",
} as const;

function backupFileRejectionOf(
  error: unknown,
): Rejected<(typeof BACKUP_FILE_REJECTIONS)[keyof typeof BACKUP_FILE_REJECTIONS]> | undefined {
  if (!(error instanceof KeyVaultError) || !(error.code in BACKUP_FILE_REJECTIONS))
    return undefined;
  return {
    ok: false,
    reason: BACKUP_FILE_REJECTIONS[error.code as keyof typeof BACKUP_FILE_REJECTIONS],
  };
}

/** 密码命令的金库失败 → 业务拒绝；认不出的原样返回 undefined（调用方继续抛）。 */
function backupPasswordRejectionOf(error: unknown): BackupPasswordRejection | undefined {
  if (isMissingBackupKeys(error)) return { ok: false, reason: "cloudBackupOff" };
  const file = backupFileRejectionOf(error);
  if (file?.reason === "decryptionFailed") return { ok: false, reason: "wrongPassword" };
  if (file) return { ok: false, reason: file.reason };
  return cloudRejectionOf(error);
}

function isPartialReset(error: unknown): boolean {
  return (
    error instanceof KeyVaultError &&
    error.code === "ERR_VAULT_CLOUD_IO" &&
    error.detail === "PartialReset"
  );
}

function isWeakPassword(error: unknown): boolean {
  return error instanceof KeyVaultError && error.code === "ERR_VAULT_WEAK_PASSWORD";
}

/**
 * 云端「备份这条腿还在」的钱包：密钥文件在（整套备份打得开）且它的秘密条目在（ADR-0183 决策 1：云腿判据 = 秘密文件存在）。
 * 元数据条目缺了不算丢——恢复时只少名字与派生索引，秘密仍在。
 */
function cloudBackedVaultIds(listing: CloudBackupListing): ReadonlySet<Address> {
  if (!listing.keyFile) return new Set<Address>();
  return new Set(
    listing.entries
      .filter((entry) => entry.kind === "seed" || entry.kind === "importedKey")
      .map((entry) => normalizeAddress(entry.vaultId)),
  );
}

/**
 * 云端那套备份里可恢复的条目数（首次使用页「恢复 N 项」）：本地钱包按秘密条目计；没有密钥文件 ⇒ 0
 * （打不开）。明文头不可信，真实可恢复数以恢复结果为准。
 */
export function restorableBackupCount(listing: CloudBackupListing): number {
  const summary = cloudBackupSummary(listing);
  return summary.phrases + summary.keys;
}

/** 云端那套备份的概况（恢复页输入密码前展示）：各种条目数 + 最近一次封装时间。明文头不可信，仅供展示。 */
export interface CloudBackupSummary {
  readonly phrases: number;
  readonly keys: number;
  readonly updatedAt: number | undefined;
}

export function cloudBackupSummary(listing: CloudBackupListing): CloudBackupSummary {
  if (!listing.keyFile) return { phrases: 0, keys: 0, updatedAt: undefined };
  const count = (kind: CloudBackupListing["entries"][number]["kind"]) =>
    listing.entries.filter((entry) => entry.kind === kind).length;
  const sealedAt = listing.entries.map((entry) => entry.sealedAt);
  return {
    phrases: count("seed"),
    keys: count("importedKey"),
    updatedAt: sealedAt.length === 0 ? undefined : Math.max(...sealedAt),
  };
}

/**
 * 忘记密码重置会删掉的条目数（重置页预告）：云端那套里本机没有的本地钱包（按秘密条目计）——它们封给旧密钥，新密码
 * 解不开。`localVaultIds` = 本机本地钱包。明文头不可信，仅供展示。
 */
export function cloudOnlyBackupCount(
  listing: CloudBackupListing,
  localVaultIds: readonly Address[],
): number {
  const local = new Set(localVaultIds.map(normalizeAddress));
  return listing.entries.filter(
    (entry) => entry.kind !== "walletMetadata" && !local.has(normalizeAddress(entry.vaultId)),
  ).length;
}

export function createLocalWalletCommands(deps: LocalWalletCommandsDeps): LocalWalletCommands {
  const { keyVault, repository, deviceSecurity } = deps;
  /** 取下一个默认钱包名「Recovery phrase N」（推进单调计数器）。 */
  async function nextDefaultWalletName(): Promise<string> {
    return defaultWalletName(await repository.takeWalletNumber());
  }
  const now = deps.now ?? (() => Date.now());
  // 最近一次手抄抽查通过的时刻（删除钱包的前置检查）。只在内存：检查要的是「刚才」，进程重启即作废正合语义。
  const backupCheckedAt = new Map<Address, number>();
  let queue: Promise<unknown> = Promise.resolve();

  function exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  }

  /** 写入金库的命令统一经此：先预判锁屏，再把金库的安全门拒绝收敛成业务拒绝；其余金库失败原样抛出。 */
  async function behindSecurityGate<T extends { readonly ok: boolean }>(
    run: () => Promise<T>,
  ): Promise<T | Rejected<DeviceSecurityRejection>> {
    if (!(await deviceSecurity.passcodeSet())) return { ok: false, reason: "deviceNotSecure" };
    try {
      return await run();
    } catch (error) {
      const reason = securityRejectionOf(error);
      if (reason) return { ok: false, reason };
      throw error;
    }
  }

  async function findWallet(vaultId: Address): Promise<LocalWallet | undefined> {
    const normalized = normalizeAddress(vaultId);
    return (await repository.list()).find((wallet) => wallet.vaultId === normalized);
  }

  /**
   * 把金库的导入结果落进元数据。归属按「账户地址 或 vaultId」找——index-0 账户移除过的 seed 钱包只剩 vaultId 能对上，
   * 只按账户找会新建一份同 vaultId 的钱包把派生账户与备份状态整个覆盖掉。
   */
  async function adoptImport(
    source: LocalWalletKind,
    imported: VaultWalletImported,
    walletName: string | undefined,
  ): Promise<Extract<ImportWalletResult, { ok: true }>> {
    const address = normalizeAddress(imported.address);
    const wallets = await repository.list();
    const owner =
      walletContaining(wallets, address) ?? wallets.find((wallet) => wallet.vaultId === address);
    if (owner) {
      // 导入私钥钱包被它的助记词升级成 seed 钱包时才需要名字；其余情形不取号（不白烧编号）
      const upgrades = owner.kind === "importedKey" && source === "seed";
      const wallet = absorbImport(
        owner,
        source,
        now(),
        upgrades ? (walletName ?? (await nextDefaultWalletName())) : "",
      );
      if (wallet !== owner) await repository.save(wallet);
      return {
        ok: true,
        outcome: "existing",
        wallet,
        address,
        backupQueued: imported.backupQueued,
      };
    }
    const wallet =
      source === "seed"
        ? newSeedWallet({
            vaultId: imported.vaultId,
            name: walletName ?? (await nextDefaultWalletName()),
            backup: "manualVerified",
            now: now(),
          })
        : newImportedKeyWallet({ vaultId: imported.vaultId, backup: "unbacked", now: now() });
    await repository.save(wallet);
    return { ok: true, outcome: "imported", wallet, address, backupQueued: imported.backupQueued };
  }

  async function recordBackup(vaultId: Address, event: BackupEvent): Promise<RecordBackupResult> {
    const wallet = await findWallet(vaultId);
    if (!wallet) return { ok: false, reason: "unknownWallet" };
    const next = recordBackupEvent(wallet, event, now());
    if (next !== wallet) await repository.save(next);
    return { ok: true, wallet: next };
  }

  /** 云端操作的共同收口：云端失败收敛成业务拒绝，其余原样抛出。 */
  async function viaCloud<T>(
    run: () => Promise<T>,
  ): Promise<T | CloudUnavailable | CloudUnreachable> {
    try {
      return await run();
    } catch (error) {
      const rejection = cloudRejectionOf(error);
      if (rejection) return rejection;
      throw error;
    }
  }

  /** 记一批钱包的云备份腿。封装期间（等认证 / 上传）元数据可能被别的命令改过——命令串行，这里重读的就是最新的。 */
  async function recordCloudBackedUp(vaultIds: readonly Address[]): Promise<LocalWallet[]> {
    const recorded: LocalWallet[] = [];
    for (const vaultId of vaultIds) {
      const latest = await findWallet(vaultId);
      if (!latest) continue;
      const next = recordBackupEvent(latest, "cloudBackedUp", now());
      if (next !== latest) await repository.save(next);
      recorded.push(next);
    }
    return recorded;
  }

  /** 有云备份腿的钱包全部回退（只有云 ⇒ 未备份，另有手抄 ⇒ 手抄态），返回回退了的。 */
  async function dropCloudLegs(): Promise<LocalWallet[]> {
    const dropped: LocalWallet[] = [];
    for (const wallet of await repository.list()) {
      if (!hasCloudBackup(wallet)) continue;
      const next = recordBackupEvent(wallet, "cloudBackupLost", now());
      await repository.save(next);
      dropped.push(next);
    }
    return dropped;
  }

  /** 静默同步状态清零（开关关了 / 钱包重置了：没有要传的，也没有排过的）。 */
  async function resetCloudBackupSync(): Promise<void> {
    await repository.saveCloudBackupSync(CLOUD_BACKUP_SYNC_IDLE);
  }

  /** 证明了记得备份密码（设定 / 加入 / 验证 / 修改 / 重置 / 恢复成功）：开关置开并记验证时间。 */
  async function markPasswordProven(): Promise<void> {
    await repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: now() });
  }

  /** 记一个待删（删除钱包时云端没删成）。本机已销毁、删除已算成功：这里失败只少一次补删，不抛。 */
  async function enqueuePendingCloudDeletion(vaultId: Address): Promise<void> {
    try {
      const pending = await repository.pendingCloudDeletions();
      if (!pending.includes(vaultId)) {
        await repository.savePendingCloudDeletions([...pending, vaultId]);
      }
    } catch {
      // 见上
    }
  }

  /**
   * 补删待删的云文件：删成的出队，没删成的留着下次再试；本机又有了同一个钱包（重新导入 / 恢复）的直接出队——它的云文件
   * 现在是新的、属于本机。后台路径，不拉起云端授权面。不抛（补删失败不拦核对与恢复）。
   */
  async function flushPendingCloudDeletions(): Promise<void> {
    try {
      const pending = await repository.pendingCloudDeletions();
      if (pending.length === 0) return;
      const local = new Set((await repository.list()).map((wallet) => wallet.vaultId));
      const remaining: Address[] = [];
      for (const vaultId of pending) {
        if (local.has(vaultId)) continue;
        try {
          await keyVault.deleteCloudBackup(vaultId, { interactive: false });
        } catch {
          remaining.push(vaultId);
        }
      }
      await repository.savePendingCloudDeletions(remaining);
    } catch {
      // 见上
    }
  }

  /** 恢复出的一个钱包落进元数据：新建 / 升级成 seed 钱包才用得上名字，备份里带的优先、缺名按本机默认名补。 */
  async function adoptRestored(
    restored: CloudBackupRestored["wallets"][number],
  ): Promise<RestoredWallet> {
    const vaultId = normalizeAddress(restored.vaultId);
    const existing = await findWallet(vaultId);
    let name = "";
    if (restored.kind === "seed" && (existing === undefined || existing.kind !== "seed")) {
      if (restored.walletName) {
        name = restored.walletName;
        // 他机的「Recovery phrase N」把本机计数器抬过去，之后新建的默认名不再重号（用户自起的同名不去重，同 MetaMask）
        const number = defaultWalletNumberOf(restored.walletName);
        if (number !== undefined) await repository.raiseWalletNumber(number + 1);
      } else {
        name = await nextDefaultWalletName();
      }
    }
    const accounts = restored.accounts.map((account) => ({
      ...account,
      address: normalizeAddress(account.address),
    }));
    const wallet = adoptRestoredBackup(
      existing,
      { vaultId, kind: restored.kind, accounts, name },
      now(),
    );
    await repository.save(wallet);
    return { outcome: existing ? "existing" : "restored", wallet, accounts };
  }

  return {
    create: () =>
      exclusive(() =>
        behindSecurityGate(async () => {
          const created = await keyVault.createMnemonic();
          const wallet = newSeedWallet({
            vaultId: created.vaultId,
            name: await nextDefaultWalletName(),
            backup: "unbacked",
            now: now(),
          });
          await repository.save(wallet);
          return {
            ok: true as const,
            wallet,
            address: wallet.vaultId,
            backupQueued: created.backupQueued,
          };
        }),
      ),

    importMnemonic: (handle, options) =>
      exclusive(async () => {
        // 名字先校验再碰金库：注定被拒的导入不该消耗一次性输入句柄
        const requested = options?.walletName?.trim();
        const parsed = requested ? parseWalletName(requested) : undefined;
        if (parsed && !parsed.ok) return parsed;
        const walletName = parsed?.name;
        return behindSecurityGate(async () => {
          return adoptImport("seed", await keyVault.importMnemonic(handle), walletName);
        });
      }),

    importPrivateKey: (handle) =>
      exclusive(() =>
        behindSecurityGate(async () => {
          return adoptImport("importedKey", await keyVault.importPrivateKey(handle), undefined);
        }),
      ),

    renameWallet: (vaultId, name) =>
      exclusive(async () => {
        const wallet = await findWallet(vaultId);
        if (!wallet) return { ok: false, reason: "unknownWallet" };
        if (wallet.kind !== "seed") return { ok: false, reason: "notSeedWallet" };
        const parsed = parseWalletName(name);
        if (!parsed.ok) return parsed;
        const next = renameSeedWallet(wallet, parsed.name);
        if (next !== wallet) await repository.save(next);
        return { ok: true, wallet: next };
      }),

    deriveAccount: (vaultId, options) =>
      exclusive(async () => {
        const wallet = await findWallet(vaultId);
        if (!wallet) return { ok: false, reason: "unknownWallet" };
        if (wallet.kind !== "seed") return { ok: false, reason: "notSeedWallet" };
        // 先判上限再调金库：派生要读 seed、会弹认证，注定被拒的派生不该让用户先过一遍生物识别。
        const rejection = deriveRejection(wallet);
        if (rejection) return { ok: false, reason: rejection };
        const index = nextDerivationIndex(wallet);
        const derived =
          options?.withSignIn === true && keyVault.deriveAccountWithSignIn !== undefined
            ? await keyVault.deriveAccountWithSignIn(wallet.vaultId, index)
            : {
                address: await keyVault.deriveAccount(wallet.vaultId, index),
                signInAuthorized: false,
              };
        const address = derived.address;
        // 串行 + 最小未占用索引下这里不会被拒（同一 seed 不同索引地址不同）；真被拒时金库里那把 key 属于已挂着的账户，不能删。
        const added = addDerivedAccount(wallet, index, address);
        if (!added.ok) return added;
        await repository.save(added.wallet);
        return {
          ok: true,
          wallet: added.wallet,
          account: { index, address: normalizeAddress(address) },
          signInAuthorized: derived.signInAuthorized,
        };
      }),

    recordManualBackupVerified: (vaultId) =>
      exclusive(async () => {
        const result = await recordBackup(vaultId, "manualVerified");
        if (result.ok) backupCheckedAt.set(result.wallet.vaultId, now());
        return result;
      }),

    deleteWallet: (vaultId) =>
      exclusive(async () => {
        const wallet = await findWallet(vaultId);
        if (!wallet) return { ok: false, reason: "unknownWallet" };
        if (!deletionCleared(backupCheckedAt.get(wallet.vaultId), now())) {
          return { ok: false, reason: "backupCheckRequired" };
        }
        const removedAddresses = walletAddresses(wallet);
        // 一次认证销毁全部：逐把删要按账户数弹认证，中途取消还会留下半个钱包。
        await keyVault.destroyWallet(wallet.vaultId, removedAddresses);
        await repository.remove(wallet.vaultId);
        backupCheckedAt.delete(wallet.vaultId);
        // 开关开着 = 用户在前台操作云备份，缺授权可以拉起授权面；关着只做尽力删除
        const interactive = (await repository.cloudBackupSettings()).enabled;
        try {
          await keyVault.deleteCloudBackup(wallet.vaultId, { interactive });
          return { ok: true, removedAddresses, cloudBackup: "deleted" };
        } catch {
          // 本机已销毁、不可回滚：云端那两个文件记进待删队列，核对 / 恢复前补删
          await enqueuePendingCloudDeletion(wallet.vaultId);
          return { ok: true, removedAddresses, cloudBackup: "pending" };
        }
      }),

    deleteAllWallets: () =>
      exclusive(async () => {
        // 认证在先：取消 ⇒ 抛出，元数据一字不动；金库清空后才清元数据，半途失败至多留下无 key 的孤儿元数据（再重置一次即清）
        await keyVault.destroyAll();
        const removedVaultIds = (await repository.list()).map((wallet) => wallet.vaultId);
        for (const vaultId of removedVaultIds) await repository.remove(vaultId);
        // 本机备份密钥随金库清空了：开关置关（云端文件保留，之后凭密码恢复或重新加入）
        await repository.saveCloudBackupSettings({ enabled: false, passwordVerifiedAt: undefined });
        await resetCloudBackupSync();
        backupCheckedAt.clear();
        return { ok: true, removedVaultIds };
      }),

    cloudBackupSettings: () => repository.cloudBackupSettings(),

    cloudBackupPlan: () =>
      exclusive(async () => {
        const listing = await viaCloud(() => keyVault.listCloudBackups({ interactive: true }));
        if ("ok" in listing) return listing;
        return {
          ok: true,
          mode: listing.keyFile ? "join" : "setup",
          localWallets: (await repository.list()).length,
        };
      }),

    enableCloudBackup: (password, accounts) =>
      exclusive(async () => {
        try {
          const wallets = await repository.list();
          let joined: boolean;
          try {
            ({ joined } = await keyVault.enableCloudBackup(
              password,
              wallets.map((wallet) => backupWalletRecord(wallet, accounts.accountOf)),
            ));
          } catch (error) {
            if (error instanceof KeyVaultError && error.code === "ERR_VAULT_WEAK_PASSWORD") {
              return { ok: false, reason: "weakPassword" };
            }
            if (error instanceof KeyVaultError && error.code === "ERR_VAULT_DECRYPTION_FAILED") {
              return { ok: false, reason: "wrongPassword" };
            }
            const rejection = cloudRejectionOf(error);
            if (rejection) return rejection;
            throw error;
          }
          const recorded = await recordCloudBackedUp(wallets.map((wallet) => wallet.vaultId));
          await markPasswordProven();
          // 刚把这一刻的全部状态传上去：它就是同步基线
          await repository.saveCloudBackupSync({
            mirror: backupMirror(
              wallets.map((wallet) => backupWalletRecord(wallet, accounts.accountOf)),
            ),
            failingSince: undefined,
          });
          return { ok: true, joined, wallets: recorded };
        } finally {
          await keyVault.discardSecretInput(password);
        }
      }),

    backUpWalletToCloud: (vaultId, accountOf) =>
      exclusive(async () => {
        const wallet = await findWallet(vaultId);
        if (!wallet) return { ok: false, reason: "unknownWallet" };
        if (!(await repository.cloudBackupSettings()).enabled) {
          return { ok: false, reason: "cloudBackupOff" };
        }
        try {
          await keyVault.backUpWalletToCloud(backupWalletRecord(wallet, accountOf));
        } catch (error) {
          if (isMissingBackupKeys(error)) return { ok: false, reason: "cloudBackupOff" };
          const rejection = cloudRejectionOf(error);
          if (rejection) return rejection;
          throw error;
        }
        const [recorded] = await recordCloudBackedUp([wallet.vaultId]);
        return { ok: true, wallet: recorded ?? wallet };
      }),

    restoreCloudBackups: (password) =>
      exclusive(async () => {
        try {
          return await behindSecurityGate(async () => {
            let restored: CloudBackupRestored;
            // 先补删：删掉的钱包不该被这次恢复带回来（补删不成也照常恢复——离线时恢复本身会报 cloudUnreachable）
            await flushPendingCloudDeletions();
            try {
              restored = await keyVault.restoreCloudBackups(password);
            } catch (error) {
              const rejection = backupFileRejectionOf(error) ?? cloudRejectionOf(error);
              if (rejection) return rejection;
              throw error;
            }
            const wallets: RestoredWallet[] = [];
            for (const wallet of restored.wallets) wallets.push(await adoptRestored(wallet));
            await markPasswordProven();
            // 云端就是刚恢复出的那份：按恢复出的账户名 / 隐藏记指纹，之后只同步与它不同的（不原样重传一遍）
            const restoredAccounts = new Map(
              wallets.flatMap((wallet) =>
                wallet.accounts.map((account) => [account.address, account]),
              ),
            );
            const sync = await repository.cloudBackupSync();
            await repository.saveCloudBackupSync({
              ...sync,
              mirror: {
                ...sync.mirror,
                ...backupMirror(
                  wallets.map(({ wallet }) =>
                    backupWalletRecord(wallet, (address) => restoredAccounts.get(address)),
                  ),
                ),
              },
            });
            return {
              ok: true as const,
              wallets,
              rejectedEntries: restored.rejectedEntries,
            };
          });
        } finally {
          await keyVault.discardSecretInput(password);
        }
      }),

    disableCloudBackup: () =>
      exclusive(async () => {
        const disabled = await viaCloud(() => keyVault.disableCloudBackup());
        if (disabled !== undefined) return disabled;
        const wallets = await dropCloudLegs();
        await repository.saveCloudBackupSettings({ enabled: false, passwordVerifiedAt: undefined });
        // 云端已整个删空：待补删的也一并作数
        await repository.savePendingCloudDeletions([]);
        await resetCloudBackupSync();
        return { ok: true, wallets };
      }),

    verifyBackupPassword: (password) =>
      exclusive(async () => {
        try {
          if (!(await repository.cloudBackupSettings()).enabled) {
            return { ok: false, reason: "cloudBackupOff" };
          }
          try {
            await keyVault.verifyBackupPassword(password);
          } catch (error) {
            const rejection = backupPasswordRejectionOf(error);
            if (rejection) return rejection;
            throw error;
          }
          await markPasswordProven();
          return { ok: true };
        } finally {
          await keyVault.discardSecretInput(password);
        }
      }),

    changeBackupPassword: (current, next) =>
      exclusive(async () => {
        try {
          if (!(await repository.cloudBackupSettings()).enabled) {
            return { ok: false, reason: "cloudBackupOff" };
          }
          try {
            await keyVault.changeBackupPassword(current, next);
          } catch (error) {
            if (isWeakPassword(error)) return { ok: false, reason: "weakPassword" };
            const rejection = backupPasswordRejectionOf(error);
            if (rejection) return rejection;
            throw error;
          }
          await markPasswordProven();
          return { ok: true };
        } finally {
          await keyVault.discardSecretInput(current);
          await keyVault.discardSecretInput(next);
        }
      }),

    resetBackupPassword: (password, accounts) =>
      exclusive(async () => {
        try {
          const wallets = await repository.list();
          const records = wallets.map((wallet) => backupWalletRecord(wallet, accounts.accountOf));
          let reset: CloudBackupReset;
          try {
            reset = await keyVault.resetBackupPassword(password, records);
          } catch (error) {
            if (isWeakPassword(error)) return { ok: false, reason: "weakPassword" };
            // 上传到一半断了：已覆盖的条目封给了新密钥、云端仍是旧密钥文件——这几个钱包的云备份两个密码都打不开。不知道是哪几个，
            // 云腿一律回退（收款硬门不能假绿），重试重置即恢复
            if (isPartialReset(error)) await dropCloudLegs();
            const rejection = cloudRejectionOf(error);
            if (rejection) return rejection;
            throw error;
          }
          const recorded = await recordCloudBackedUp(wallets.map((wallet) => wallet.vaultId));
          await markPasswordProven();
          // 云端此刻就是本机全部状态：它就是同步基线
          await repository.saveCloudBackupSync({
            mirror: backupMirror(records),
            failingSince: undefined,
          });
          // 待删的云文件封给旧密钥，已随「后删」一并删掉；有没删成的留着，由之后的核对补删
          if (reset.leftoverEntries === 0) await repository.savePendingCloudDeletions([]);
          return { ok: true, wallets: recorded, removedEntries: reset.removedEntries };
        } finally {
          await keyVault.discardSecretInput(password);
        }
      }),

    syncCloudBackup: (accounts) =>
      exclusive(async () => {
        if (!(await repository.cloudBackupSettings()).enabled) {
          return { ok: false, reason: "cloudBackupOff" };
        }
        await flushPendingCloudDeletions();
        const state = await repository.cloudBackupSync();
        const before = await repository.list();
        const records = before.map((wallet) => backupWalletRecord(wallet, accounts.accountOf));
        const changed = diffBackupMirror(state.mirror, records);
        try {
          if (changed.length > 0) await keyVault.queueCloudBackupEntries({ wallets: changed });
        } catch (error) {
          if (isMissingBackupKeys(error)) return { ok: false, reason: "cloudBackupOff" };
          throw error;
        }
        const flushed = await keyVault.flushCloudBackupQueue();
        const secretsUp = flushed.uploaded
          .filter(isBackupSecretEntry)
          .map((entry) => normalizeAddress(entry.vaultId));
        const wasBacked = new Set(before.filter(hasCloudBackup).map((wallet) => wallet.vaultId));
        const recorded = await recordCloudBackedUp(secretsUp);
        const at = now();
        const failingSince = flushed.pending.length === 0 ? undefined : (state.failingSince ?? at);
        const next: CloudBackupSyncState = { mirror: backupMirror(records), failingSince };
        // 没变不写盘：壳按元数据变化触发同步，空转的同步不该再触发一次写盘通知
        if (JSON.stringify(next) !== JSON.stringify(state)) {
          await repository.saveCloudBackupSync(next);
        }
        return {
          ok: true,
          backedUp: recorded.filter((wallet) => !wasBacked.has(wallet.vaultId)),
          pending: flushed.pending,
          stalled: failingSince !== undefined && at - failingSince >= CLOUD_SYNC_STALLED_AFTER_MS,
        };
      }),

    discardPassword: (handle) => keyVault.discardSecretInput(handle),

    listCloudBackups: async () => {
      const listing = await viaCloud(() => keyVault.listCloudBackups({ interactive: true }));
      return "ok" in listing ? listing : { ok: true, listing };
    },

    reconcileCloudBackups: () =>
      exclusive(async () => {
        const listing = await viaCloud(() => keyVault.listCloudBackups({ interactive: false }));
        if ("ok" in listing) return listing;
        await flushPendingCloudDeletions();
        const present = cloudBackedVaultIds(listing);
        const lost: LocalWallet[] = [];
        for (const wallet of await repository.list()) {
          if (!hasCloudBackup(wallet) || present.has(wallet.vaultId)) continue;
          const next = recordBackupEvent(wallet, "cloudBackupLost", now());
          await repository.save(next);
          lost.push(next);
        }
        return { ok: true, lost };
      }),

    countCloudOnlyWallets: async () => {
      const listing = await viaCloud(() => keyVault.listCloudBackups({ interactive: false }));
      if ("ok" in listing) return listing;
      const local = new Set((await repository.list()).map((wallet) => wallet.vaultId));
      const count = [...cloudBackedVaultIds(listing)].filter(
        (vaultId) => !local.has(vaultId),
      ).length;
      return { ok: true, count };
    },

    wallets: () => repository.list(),

    walletOf: async (address) => walletContaining(await repository.list(), address),
  };
}
