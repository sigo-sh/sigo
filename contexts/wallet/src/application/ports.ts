// 本地钱包 context 的三个 port（ADR-0177 决策 1 / 6）。实现：壳内原生模块适配器
// （apps/mobile/modules/sigla-key-vault）与本包 `/testing` 门的内存 fake。
// 公开面只有地址、签名、布尔与不透明句柄——**没有**任何把助记词 / 私钥交给 JS 的方法；
// 签名收完整 typed data / 交易，金库自己编码哈希，**没有**收 digest 的入口。
import type { Address } from "@sigla/shared-kernel";

import type { BackupWalletRecord } from "../domain/backupMetadata";
import type { VaultSecurityLevel } from "../domain/deviceSecurity";
import type { DerivedAccount, LocalWallet, LocalWalletKind } from "../domain/localWallet";

export type Hex = `0x${string}`;

/** 原生秘密输入 view（助记词 / 私钥输入框）交给 JS 的一次性不透明句柄；秘密本身从不进 JS。 */
export type SecretInputHandle = string;

/** 金库里一把 key 的档：确认档（原生确认面 + user presence，原子批签）或静默档。EVM 交易档 = 确认档 key + 交易白名单。 */
export type VaultKeyTier = "confirmed" | "silent";

export interface VaultKey {
  readonly address: Address;
  readonly tier: VaultKeyTier;
}

export interface VaultWalletCreated {
  /** 新本地钱包的键 = index-0 地址。 */
  readonly vaultId: Address;
  /** index-0 账户地址（== vaultId）。 */
  readonly address: Address;
  /**
   * 云备份开关开着（本机钉着备份密钥）且秘密是这次新落金库的：原生已趁秘密还在手里当场封装、签名，放进本机待上传队列
   * （ADR-0183 决策 3），之后由 `flushCloudBackupQueue` 上传——不再读秘密、不弹认证。
   */
  readonly backupQueued: boolean;
}

export interface VaultWalletImported extends VaultWalletCreated {
  /** 金库里已有同一粒 seed / 同一把私钥：不覆盖、原样返回。 */
  readonly alreadyExisted: boolean;
}

/** EIP-712 typed data 的完整结构（金库自己做 `hashStruct`）。 */
export interface TypedDataPayload {
  readonly domain: {
    readonly name?: string;
    readonly version?: string;
    readonly chainId?: number;
    readonly verifyingContract?: Address;
    readonly salt?: Hex;
  };
  readonly types: Readonly<
    Record<string, readonly { readonly name: string; readonly type: string }[]>
  >;
  readonly primaryType: string;
  readonly message: Readonly<Record<string, unknown>>;
}

/** EIP-1559 交易的完整结构。数量全程 bigint，不经 JS number。 */
export interface EvmTransactionRequest {
  readonly chainId: number;
  readonly nonce: number;
  readonly gas: bigint;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
}

/**
 * CCTP 入金意图（SIGLA-1500 / 父票 SIGLA-1492 决策 13）：JS 只交金额、费上限与预读的链上状态；EIP-3009 授权的
 * nonce / 有效期、calldata 与授权签名全部由原生生成，授权签名不出原生。数量全程 bigint。
 */
export interface CctpDepositIntent {
  /** Arbitrum chainId（42161 / 421614），决定网络与全部合约地址。 */
  readonly chainId: number;
  /** 入金额（USDC 最小单位）。 */
  readonly amount: bigint;
  /** Circle fast transfer 费上限（USDC 最小单位），≤ `amount`。 */
  readonly maxFee: bigint;
  readonly nonce: number;
  readonly gas: bigint;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}

/**
 * 原子批签的一步：只有完整 payload（父票决策 3 / 16）——typed data 绑 EIP-712 digest，交易绑完整 unsigned tx
 * （nonce / gas 三项 / chainId 都在确认前定死），CCTP 入金走意图。没有 digest、没有任何展示字段。
 */
export type BatchStep =
  | { readonly kind: "typedData"; readonly typedData: TypedDataPayload }
  /**
   * Sigla Bot 委托授权（SIGLA-1828，ADR-0188 §2.4 步骤 3 / 4）：`approveAgent`（`sigla-bot`）+ 服务端签发的请求原文与
   * attestation。原生验签（签发地址 ∈ 编译期登记表）并逐字核对后才亮 bot 专属确认面；本 context 不解读两者，原样过桥。
   */
  | {
      readonly kind: "botAgentApproval";
      readonly typedData: TypedDataPayload;
      readonly attestation: BotAgentAttestation;
    }
  | { readonly kind: "evmTransaction"; readonly transaction: EvmTransactionRequest }
  | { readonly kind: "cctpDepositIntent"; readonly intent: CctpDepositIntent };

/** 服务端签发的 Bot 授权请求（JSON 原文）+ 它的 EIP-712 attestation 签名：金库按原文重算 digest 验签，不信任何别的字段。 */
export interface BotAgentAttestation {
  readonly authorizationJson: string;
  readonly attestation: Hex;
}

export interface SignedEvmTransaction {
  /** EIP-2718 编码的已签名交易，可直接 `eth_sendRawTransaction`。 */
  readonly rawTransaction: Hex;
  readonly hash: Hex;
}

/**
 * 电脑发来的待签请求的非签名上下文（ADR-0250 §5）：server 报来的电脑名与位置 / 网络，原生确认面在发起方卡里标注
 * 「Reported by the computer」，Rust 不为其背书，也不与签名内容混排。字段全部可缺，缺了原生降级为「未知」。
 */
export interface BatchRequester {
  readonly computer: string | null;
  readonly city?: string | null;
  /** 与本机同一出口 IP；不知道传 null（原生按异网警示）。 */
  readonly sameNetwork?: boolean | null;
}

/** 与 `BatchStep` 同序：typed data 得 65 B 签名，EVM 交易与 CCTP 意图各得一笔已签交易。 */
export type BatchStepSignature =
  | { readonly kind: "typedData"; readonly signature: Hex }
  | ({ readonly kind: "transaction" } & SignedEvmTransaction);

/** 云备份落点：iOS iCloud / Android Google Drive appDataFolder；`debugSimulator` 只出现在 Debug 模拟器包。 */
export type CloudBackupProvider = "icloud" | "googleDrive" | "debugSimulator";

/** 落点不可用的原因：没登录云账户 / 平台不支持或未配置 / 需要先授权（Android 后台核对时）。 */
export type CloudBackupUnavailableReason = "noAccount" | "unsupported" | "authRequired";

export type CloudBackupAvailability =
  | { readonly available: true; readonly provider: CloudBackupProvider }
  | { readonly available: false; readonly reason: CloudBackupUnavailableReason };

/**
 * 云端条目种类（明文头）：一个本地钱包两个条目——秘密（`seed` / `importedKey`，封装后不再改写）+ 元数据
 * （`walletMetadata`）。另有一个密钥文件，不算条目（ADR-0183 决策 4）。
 */
export type CloudBackupEntryKind = LocalWalletKind | "walletMetadata";

/** 云端清单的一条：明文头（不需要密码即可读出；不可信，恢复时由签名与密文核对）。 */
export interface CloudBackupEntry {
  /** 本地钱包条目 = 其 `vaultId`。 */
  readonly vaultId: Address;
  readonly kind: CloudBackupEntryKind;
  /** 封装时间（ms，原生时钟）。 */
  readonly sealedAt: number;
}

export interface CloudBackupListing {
  readonly provider: CloudBackupProvider;
  /** 云端有密钥文件 = 有一套可恢复的备份（开开关时要用它的密码加入，而不是另起一套）。 */
  readonly keyFile: boolean;
  readonly entries: readonly CloudBackupEntry[];
}

export interface RestoredBackupAccount extends DerivedAccount {
  readonly name: string | undefined;
  readonly hidden: boolean;
}

/** 恢复出的一个本地钱包：秘密已落金库，账户按元数据的派生索引重新派生落盘（seed 恒含 index 0）。 */
export interface RestoredBackupWallet {
  readonly vaultId: Address;
  readonly kind: LocalWalletKind;
  /** 金库里本就有同一粒 seed / 同一把私钥（不覆盖）。 */
  readonly alreadyExisted: boolean;
  readonly walletName: string | undefined;
  readonly accounts: readonly RestoredBackupAccount[];
}

/** 忘记密码重置的结果（ADR-0183 决策 5）。 */
export interface CloudBackupReset {
  /** 已删掉的、仅云端有且新密钥解不开的旧条目数。 */
  readonly removedEntries: number;
  /** 本该删、却没删成的旧条目数（离线等；它们封给旧密钥，恢复时会被当作解不开的条目跳过）。 */
  readonly leftoverEntries: number;
}

/**
 * 排进待上传队列的非秘密条目（ADR-0183 决策 4）：元数据按当前状态重封（不读秘密、不弹认证）。
 * 同一个云文件后排的覆盖先排的。
 */
export interface CloudBackupQueueRequest {
  /** 只封元数据文件；`vaultId` 必须是金库里的钱包、种类对得上，否则整批拒。 */
  readonly wallets: readonly BackupWalletRecord[];
}

/** 待上传队列里的一个云文件操作。 */
export interface CloudBackupQueueEntry {
  /** 本地钱包条目 = 其 `vaultId`。 */
  readonly vaultId: Address;
  readonly kind: CloudBackupEntryKind;
  /** 删除这个云文件，而不是写入。 */
  readonly removal: boolean;
}

/** 一次上传队列的结果：队列按序上传，第一个失败即停（云端不可用 / 离线时余下的多半也失败），没传成的留在队列里。 */
export interface CloudBackupFlushed {
  readonly uploaded: readonly CloudBackupQueueEntry[];
  readonly pending: readonly CloudBackupQueueEntry[];
}

export interface CloudBackupRestored {
  readonly wallets: readonly RestoredBackupWallet[];
  /** 验签 / 解封没过的条目数（伪造或被篡改），已跳过、不影响其余条目。 */
  readonly rejectedEntries: number;
}

/**
 * 密钥金库 port。失败一律以 `KeyVaultError` reject（码表见 ./keyVaultError）。
 * 需要 user presence 的操作（派生读 seed、确认档签名、删确认档 key / seed）由实现自己弹系统认证面。
 */
export interface KeyVault {
  /** 原生生成 12 词助记词并派生 index-0 确认档 key。设备安全门不过即拒。 */
  createMnemonic(): Promise<VaultWalletCreated>;
  /** `handle` 来自原生助记词输入 view。 */
  importMnemonic(handle: SecretInputHandle): Promise<VaultWalletImported>;
  /** `handle` 来自原生私钥输入 view。导入私钥 = 单地址确认档 key，vaultId 即其地址。 */
  importPrivateKey(handle: SecretInputHandle): Promise<VaultWalletImported>;
  /** 从 seed 派生 `index` 账户并把该地址私钥单独落盘（之后签名不再解封 seed）。 */
  deriveAccount(vaultId: Address, index: number): Promise<Address>;
  /**
   * 同 `deriveAccount`，但那一次原生确认面同时签发 Sigla 登录预授权（ADR-0362 §2–§3）：不另弹系统认证框，不新增认证次数。
   * `signInAuthorized=false` = 派生出的地址本就在金库里（非新号）。平台原生没有这个能力 ⇒ 不提供，调用方退回 `deriveAccount`。
   */
  deriveAccountWithSignIn?(
    vaultId: Address,
    index: number,
  ): Promise<{ readonly address: Address; readonly signInAuthorized: boolean }>;
  /** 随机生成一把静默档 key（不派生、不备份）。 */
  createSilentKey(): Promise<Address>;
  /** 静默档单签（agent 代签）：不弹认证、无确认面。确认档 key 一律 `ERR_VAULT_POLICY_REJECTED`（detail `ConfirmationRequired`）。 */
  signTypedData(address: Address, typedData: TypedDataPayload): Promise<Hex>;
  /**
   * 确认档唯一签名入口（原生 WYSIWYS + 原子批签，SIGLA-1502 / 1503）：整批（1–4 步）过签名策略——任一步拒 ⇒ 不亮
   * 确认面、`ERR_VAULT_POLICY_REJECTED`（detail = `PolicyRejection` 名）→ 原生整屏确认面渲染每步 → 确认后一次 user
   * presence → 一次签完整批、同序返回。取消 ⇒ `ERR_VAULT_USER_CANCELED`；静默档 key ⇒ `ERR_VAULT_POLICY_REJECTED`
   * （detail `TierMismatch`）；步数越界 ⇒ `ERR_VAULT_INVALID_REQUEST`。签名只针对确认面展示过的内容。
   */
  confirmAndSign(
    address: Address,
    batch: readonly BatchStep[],
    requester?: BatchRequester,
  ): Promise<readonly BatchStepSignature[]>;
  /** 金库里全部 key（不含 seed 条目本身）。 */
  listAccounts(): Promise<readonly VaultKey[]>;
  /**
   * 这把静默档 key 还在不在。只查这一条，不列全库、不弹认证。
   * iOS 真机上 `listAccounts` 会扫到确认档条目，不可交互 context 被 Secure Enclave 整批拒绝
   * （SIGLA-1581）；agent 槽位核对必须走这里。
   */
  hasSilentKey(address: Address): Promise<boolean>;
  /** 删一把 key（确认档或静默档）。不存在不算错。 */
  remove(address: Address): Promise<void>;
  /**
   * 销毁整个本地钱包：过**一次** user presence，删 `addresses` 这几把确认档 key 与 `vaultId` 的 seed 条目（导入私钥
   * 钱包没有 seed 条目，只删 key）。用户取消认证 ⇒ 什么都不删（`ERR_VAULT_USER_CANCELED`）。不存在的条目不算错。
   */
  destroyWallet(vaultId: Address, addresses: readonly Address[]): Promise<void>;
  /**
   * 重置钱包：过**一次** user presence，清空金库**全部**条目——seed、确认档 key、静默档 agent key 一把不留（不读任何条目，
   * 按钱包逐个 `destroyWallet` 会弹多次认证、中途取消还会留下半个金库）。用户取消认证 ⇒ 什么都不删
   * （`ERR_VAULT_USER_CANCELED`）。云备份不在金库，不碰。
   */
  destroyAll(): Promise<void>;
  securityLevel(): Promise<VaultSecurityLevel>;
  /** 云备份落点是否可用。不弹任何 UI。 */
  cloudBackupAvailability(): Promise<CloudBackupAvailability>;
  /**
   * 云端清单（密钥文件在不在 + 各条目明文头）。读不到（离线 / 缺授权）⇒ reject（`ERR_VAULT_CLOUD_IO` /
   * `ERR_VAULT_CLOUD_UNAVAILABLE`），不返回空清单——调用方据「清单里没有」回退备份状态，读失败不能被当成「没有」。
   * `interactive: false` = 后台核对，缺授权不拉起授权面。
   */
  listCloudBackups(options: { readonly interactive: boolean }): Promise<CloudBackupListing>;
  /**
   * 打开 App 级云备份开关（ADR-0183 决策 1 / 2）：云端已有密钥文件 ⇒ 用 `password` 解开、沿用那对备份密钥（错误密码与篡改
   * 同一个 `ERR_VAULT_DECRYPTION_FAILED`，`joined: true`）；没有 ⇒ 原生生成加密 + 签名两对密钥、用 `password` 封进密钥文件
   * （不满足策略 ⇒ `ERR_VAULT_WEAK_PASSWORD`，什么都不封、不弹认证）。之后**一次** user presence 读出 `wallets` 的全部秘密，
   * 连同元数据逐条封装上传；成功后本机钉公钥、存签名私钥。`password` 来自原生密码输入 view（不进 JS、不落盘）。
   */
  enableCloudBackup(
    password: SecretInputHandle,
    wallets: readonly BackupWalletRecord[],
  ): Promise<{ readonly joined: boolean }>;
  /**
   * 开关开着时把一个本地钱包补进备份（秘密 + 元数据）：一次 user presence 读秘密，用本机钉住的公钥与签名私钥封装上传，
   * 不要密码。本机没有备份密钥 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）。
   */
  backUpWalletToCloud(wallet: BackupWalletRecord): Promise<void>;
  /**
   * 把非秘密条目排进本机待上传队列（ADR-0183 决策 4）：用本机钉住的公钥与签名私钥封装，不读秘密、不弹认证、不要密码，
   * 也不碰云端。本机没有备份密钥 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）。
   */
  queueCloudBackupEntries(request: CloudBackupQueueRequest): Promise<void>;
  /**
   * 上传本机待上传队列（新建 / 导入时封好的秘密 + 排进来的元数据）：只搬已封好的字节，不读秘密、
   * 不弹认证、不拉起云端授权面。云端失败不 reject——没传成的留在队列、在 `pending` 里报出，下次再传。
   */
  flushCloudBackupQueue(): Promise<CloudBackupFlushed>;
  /**
   * 一次密码恢复全部（ADR-0183 决策 6）：解开密钥文件（错误密码 / 篡改 ⇒ `ERR_VAULT_DECRYPTION_FAILED`，不区分；云端没有
   * 密钥文件 ⇒ `ERR_VAULT_BACKUP_NOT_FOUND`）→ 逐条验签解封（伪造 / 篡改的条目跳过并计数）→ 秘密落金库、按元数据派生落盘 →
   * 本机钉这套公钥、存签名私钥。设备安全门同导入。
   */
  restoreCloudBackups(password: SecretInputHandle): Promise<CloudBackupRestored>;
  /**
   * 验证备份密码（ADR-0183 决策 5）：读云端密钥文件，用 `password` 解开并核对解出的公钥对就是本机钉住的那套——错误密码、
   * 篡改、被换成别的一套密钥文件一律 `ERR_VAULT_DECRYPTION_FAILED`（无 oracle）。不读秘密、不弹认证、不写云端。本机没有
   * 备份密钥 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）；云端没有密钥文件 ⇒ `ERR_VAULT_BACKUP_NOT_FOUND`。
   */
  verifyBackupPassword(password: SecretInputHandle): Promise<void>;
  /**
   * 修改备份密码（ADR-0183 决策 5）：先判新密码策略（不满足 ⇒ `ERR_VAULT_WEAK_PASSWORD`，什么都不解）→ 用 `current` 解开密钥
   * 文件（与 `verifyBackupPassword` 同一套核对与错误）→ 用 `next` 重封同两把私钥、写回密钥文件。公钥不变 ⇒ 条目一个不动，
   * 别的设备钉住的公钥照样可用。不读秘密、不弹认证。两个句柄都来自原生密码输入 view。
   */
  changeBackupPassword(current: SecretInputHandle, next: SecretInputHandle): Promise<void>;
  /**
   * 忘记密码重置（ADR-0183 决策 5）：不要旧密码、不要求开关开着。先判 `password` 策略（不满足 ⇒ `ERR_VAULT_WEAK_PASSWORD`，
   * 不弹认证）→ 原生生成新的一套备份密钥 → **一次** user presence 读出 `wallets` 的全部秘密，连同元数据封给新公钥 →
   * **先覆盖**：逐条上传，新密钥文件最后写（提交点）→ 本机钉新公钥、存新签名私钥、清待上传队列 → **后删**：云端其余条目
   * （仅云端有、新密钥解不开的旧文件）尽力删除。提交点之前失败（取消认证 / 上传中断）⇒ reject，旧密钥文件与本机旧密钥都在、
   * 云端一个文件不先删。
   */
  resetBackupPassword(
    password: SecretInputHandle,
    wallets: readonly BackupWalletRecord[],
  ): Promise<CloudBackupReset>;
  /**
   * 删云端这个钱包的备份（秘密 + 元数据两个条目，不碰本机金库）；先撤掉本机待上传队列里它的条目（云端没删成也不会被之后的
   * 上传带回来）。文件不存在不算错。`interactive: false` = 后台 / 尽力删除，
   * 缺授权不拉起授权面（直接 reject）。
   */
  deleteCloudBackup(vaultId: Address, options: { readonly interactive: boolean }): Promise<void>;
  /**
   * 关闭 App 级云备份开关（ADR-0183 决策 1）：删云端**全部**备份文件——条目在先、密钥文件最后（中途失败云端仍是一套打得开的
   * 备份，核对按缺了的条目回退）——再删本机备份密钥（钉住的公钥 + 签名私钥）与待上传队列。不读任何秘密、不弹认证。云端失败 ⇒
   * reject（`ERR_VAULT_CLOUD_IO` / `ERR_VAULT_CLOUD_UNAVAILABLE`），本机备份密钥与队列不动。
   */
  disableCloudBackup(): Promise<void>;
  /**
   * 释放一个密码句柄。备份密码句柄在原生是「借用」语义——开开关 / 恢复都不消耗它，直到调用方显式释放或 5 分钟过期；
   * 句柄的持有者负责在流程结束时释放。不存在不算错。
   */
  discardSecretInput(handle: SecretInputHandle): Promise<void>;
}

/** App 级云备份开关的本机状态（非秘密；备份密钥本身在原生 Keychain / Keystore）。 */
export interface CloudBackupSettings {
  readonly enabled: boolean;
  /** 最近一次证明记得备份密码的时间（设定 / 加入 / 验证 / 修改 / 重置 / 恢复成功）；从没有 = `undefined`。 */
  readonly passwordVerifiedAt: number | undefined;
}

/**
 * 云备份静默同步的本机状态（ADR-0183 决策 3 / 4）。
 */
export interface CloudBackupSyncState {
  /**
   * 本机已排进上传队列（或刚恢复 / 打开时已在云端）的元数据条目指纹（键 `wallet:<vaultId>`）：
   * 同步只重封指纹变了的。
   */
  readonly mirror: Readonly<Record<string, string>>;
  /** 这一段连续失败（同步后队列仍没清空）从何时开始；队列清空即 `undefined`。 */
  readonly failingSince: number | undefined;
}

/** 从没同步过 / 开关关了 / 钱包重置了：空指纹、没在失败。 */
export const CLOUD_BACKUP_SYNC_IDLE: CloudBackupSyncState = { mirror: {}, failingSince: undefined };

/**
 * 本地钱包元数据仓储。只存非秘密元数据（种类、钱包名、派生账户集、备份状态与时间戳）、「Recovery phrase N」的单调编号计数器
 * 与云备份开关 / 静默同步状态（封好的待上传字节在原生队列，不在这里）。钱包名上线前的存量由实现负责一次性迁移（`migrateWalletNames`），`list()` 返回的 seed 钱包恒有名字。
 */
export interface LocalWalletRepository {
  list(): Promise<readonly LocalWallet[]>;
  /** 按 `vaultId` upsert。 */
  save(wallet: LocalWallet): Promise<void>;
  remove(vaultId: Address): Promise<void>;
  /** 取下一个钱包编号并推进计数器（只增不减：删除钱包、取号后建钱包失败都不回收）。 */
  takeWalletNumber(): Promise<number>;
  /** 把计数器抬到至少 `next`（恢复他机备份里的「Recovery phrase 5」时用，避免之后新建撞名）；已不小于则不动。 */
  raiseWalletNumber(next: number): Promise<void>;
  /** 云备份开关状态；从没设过 = 关、未验证过。 */
  cloudBackupSettings(): Promise<CloudBackupSettings>;
  saveCloudBackupSettings(settings: CloudBackupSettings): Promise<void>;
  /**
   * 待删的云端备份（ADR-0183 决策 8）：开关开着时删了本机钱包、云端那两个文件却没删成（离线等）的 `vaultId`，
   * 由之后的核对 / 恢复补删。从没有 = 空。
   */
  pendingCloudDeletions(): Promise<readonly Address[]>;
  savePendingCloudDeletions(vaultIds: readonly Address[]): Promise<void>;
  /** 静默同步状态；从没有 = 空指纹、零失败。 */
  cloudBackupSync(): Promise<CloudBackupSyncState>;
  saveCloudBackupSync(state: CloudBackupSyncState): Promise<void>;
}

/** 设备安全策略探测（锁屏密码是否已设）。硬件级别归 `KeyVault.securityLevel`。 */
export interface DeviceSecurityPolicy {
  passcodeSet(): Promise<boolean>;
}
