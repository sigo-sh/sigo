import { NativeModule, requireNativeModule } from "expo";
import type { Hex } from "viem";

import type { VaultSecurityLevel } from "@sigla/wallet";

import { toKeyVaultError } from "./keyVaultError";
import { createSignInPreauthorization } from "./signInPreauthorization";

// 密钥金库原生模块的 JS 门面（`KeyVault` port 的 adapter 是同目录 ./nativeKeyVault，由壳注入）。
// 公开面只有地址、签名、布尔与不透明句柄：没有任何把助记词 / 私钥交给 JS 的方法（ADR-0177 决策 1）；
// 签名收完整 typed data / 交易，原生自己编码哈希，没有收 digest 的入口（决策 3）。
// 确认档只有 `confirmAndSign` 一个入口（SIGLA-1502）：原生整屏确认面渲染 Rust preview。唯一的展示入参是配对登录的
// 非签名上下文（ADR-0208 §3），原生只在 Rust 判定为配对登录的批上渲染并标注来源，其余批带上即拒。
// 所有 reject 统一收敛成 `KeyVaultError`（码表见 ./keyVaultError）。

export type BiometryKind = "faceId" | "touchId" | "biometric" | "none";

export interface DeviceSecurityStatus {
  /** 设备已设锁屏密码。false ⇒ 创建 / 导入一律 `ERR_VAULT_DEVICE_NOT_SECURE`。 */
  passcodeSet: boolean;
  securityLevel: VaultSecurityLevel;
  biometry: BiometryKind;
}

export interface VaultWalletImport {
  /** 本地钱包键 = index-0 地址（导入私钥则为该地址）。 */
  vaultId: string;
  address: string;
  /** 金库里已有同一把（导入重复）：不覆盖、原样返回。 */
  alreadyExisted: boolean;
  /** 云备份开关开着、秘密是这次新落金库的：已当场封进待上传队列（ADR-0183 决策 3）。 */
  backupQueued: boolean;
}

export type VaultEntryKind = "seed" | "master" | "silent";

export interface VaultEntry {
  kind: VaultEntryKind;
  /** seed 为 vaultId，key 为地址；一律小写。 */
  id: string;
}

/** EIP-1559 交易：数量一律十进制字符串（`bigint.toString()`），不经 JS number。 */
export interface VaultEvmTransaction {
  chainId: string;
  nonce: string;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  to: Hex;
  value: string;
  data: Hex;
}

export interface VaultSignedTransaction {
  /** EIP-2718 编码的已签名交易，可直接 `eth_sendRawTransaction`。 */
  rawTransaction: Hex;
  hash: Hex;
}

/** CCTP 入金意图（SIGLA-1500）：数量一律十进制字符串。授权 nonce / 有效期 / calldata 由原生生成，JS 不经手。 */
export interface VaultCctpDepositIntent {
  /** Arbitrum chainId（42161 / 421614）。 */
  chainId: string;
  /** USDC 最小单位（6 位小数）。 */
  amount: string;
  maxFee: string;
  nonce: string;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
}

/** 原子批签的一步：只有完整 payload，没有 digest、没有展示字段。 */
export type VaultBatchStep =
  | { kind: "typedData"; typedDataJson: string }
  | { kind: "evmTransaction"; transaction: VaultEvmTransaction }
  | { kind: "cctpDepositIntent"; intent: VaultCctpDepositIntent }
  /**
   * Sigla 用户登录 SIWE 原文（SIGLA-1630 iOS / SIGLA-1702 Android）：只放行构建环境（原生配置，不是入参）的规范登录挑战，
   * 签 EIP-191 digest。只能是一批的第一步，后面至多跟电脑设备 agent 授权 + builder fee（ADR-0207 §4），别的形状整批拒
   * （`ERR_VAULT_INVALID_REQUEST` / `Batch`）。`requestId` = 将要兑换的挑战 ID，原文的 Request ID 必须与之相符。
   */
  | { kind: "siweLogin"; message: string; requestId: string }
  /**
   * Sigla Bot 委托授权（SIGLA-1828，ADR-0188 §2.4 步骤 4）：`approveAgent`（`sigla-bot`）typed data + 服务端签发的
   * `BotAgentAuthorization` 请求原文与 attestation（`0x` + 130 hex）。原生验签（签发地址 ∈ 编译期按网络登记表）、master /
   * 地址 / 名字 / 网络逐字相等、原生时钟在请求窗口内才放行，任一不符 `ERR_VAULT_POLICY_REJECTED` / `AgentNotAllowed`；
   * 只能是一批的第一步，后面至多跟同网 `approveBuilderFee`。签名回 `typedData`。
   */
  | {
      kind: "botAgentApproval";
      typedDataJson: string;
      authorizationJson: string;
      attestation: Hex;
    };

/**
 * 扫码配对登录批的非签名上下文（ADR-0208 §3）：server `scan` 报来的电脑信息与顶替对象 + 本机账户名。原生面在电脑卡里
 * 标注「电脑上报」、不与签名字段混排，Rust 不为其背书；缺哪项就降级为「未知」，不阻断签名。约束（原生强制）：
 * - 只能随配对登录批（`siweLogin` [+ 设备 approveAgent] [+ approveBuilderFee]）递入，其余批带上 ⇒ `ERR_VAULT_INVALID_REQUEST` / `PairingContext`；
 * - 批里签了设备 agent 时 `replacedAgentName` 必须等于签的 agent 名（同名即顶替），否则同上拒。
 */
export interface VaultPairingContext {
  /** 电脑型号 / 客户端（server `device.label`）。 */
  computer?: string | null;
  /** IP 归属地城市。 */
  city?: string | null;
  /** 与本机同一出口 IP；不知道传 null（原生按异网警示）。 */
  sameNetwork?: boolean | null;
  /** 本机账户名（地址由 Rust 给）。 */
  accountName?: string | null;
  /** 满额时被顶掉的旧电脑（server `replace.deviceLabel`）。 */
  replacedComputer?: string | null;
  /** 被顶掉的旧电脑的 agent 名（server `replace.agentName`）；有它才显示「将退出」行。 */
  replacedAgentName?: string | null;
}

/** 与 `VaultBatchStep` 同序：typed data / SIWE 登录得 65 B 签名，EVM 交易与 CCTP 意图得一笔已签交易。 */
export type VaultStepSignature =
  | { kind: "typedData"; signature: Hex }
  | ({ kind: "evmTransaction" } & VaultSignedTransaction)
  /** SIWE 登录步骤：65 B EIP-191 签名。 */
  | { kind: "personalMessage"; signature: Hex };

export type SecretInputKind = "mnemonic" | "privateKey" | "backupPassword";

/** 云备份落点可用性（SIGLA-1486）。`reason` 原样是原生 detail：`NoAccount` / `Unsupported`。 */
export type NativeCloudBackupAvailability =
  | { available: true; provider: "icloud" | "googleDrive" | "debugSimulator" }
  | { available: false; reason: string };

/** 云端条目的明文头（ADR-0183）。头部不可信，恢复时由签名与密文核对。 */
export interface NativeCloudBackupEntry {
  /** EIP-55。 */
  vaultId: string;
  kind: "seed" | "importedKey" | "walletMetadata";
  /** 封装时间（ms）。 */
  sealedAt: number;
}

export interface NativeCloudBackupListing {
  provider: "icloud" | "googleDrive" | "debugSimulator";
  /** 云端有密钥文件（= 有一套可恢复的备份）。 */
  keyFile: boolean;
  entries: NativeCloudBackupEntry[];
}

/** 一个本地钱包的备份元数据（非秘密）。秘密不过桥：原生按 `vaultId` 自己读金库。 */
export interface NativeBackupWallet {
  vaultId: string;
  kind: "seed" | "importedKey";
  walletName: string | null;
  accounts: { index: number; name: string | null; hidden: boolean }[];
}

/** 待上传队列里的一个云文件操作（ADR-0183 决策 4）。 */
export interface NativeCloudBackupQueueEntry {
  /** 本地钱包条目 = `vaultId`。 */
  vaultId: string;
  kind: NativeCloudBackupEntry["kind"];
  /** 删除这个云文件。 */
  removal: boolean;
}

export interface NativeCloudBackupFlushed {
  uploaded: NativeCloudBackupQueueEntry[];
  pending: NativeCloudBackupQueueEntry[];
}

export interface NativeCloudRestoreAll {
  wallets: {
    vaultId: string;
    kind: "seed" | "importedKey";
    alreadyExisted: boolean;
    walletName?: string;
    accounts: { index: number; address: string; name?: string; hidden: boolean }[];
  }[];
  rejectedEntries: number;
}

/**
 * 手抄备份会话：一次 user presence 换 10 分钟的原生展示 + 抽查校验。JS 只拿 id 与格数，秘密从不过桥。
 * 助记词会话 = 一格一个词；私钥会话（SIGLA-1485）= 64 位十六进制切成 16 格、每格 4 位，展示 / 抽查 view 同一套。
 */
export interface BackupSession {
  sessionId: string;
  wordCount: number;
}

declare class SiglaKeyVaultNativeModule extends NativeModule<Record<string, never>> {
  getDeviceSecurity(): Promise<DeviceSecurityStatus>;
  createMnemonicWallet(wordCount: 12 | 24): Promise<VaultWalletImport>;
  importMnemonic(inputHandle: string): Promise<VaultWalletImport>;
  importPrivateKey(inputHandle: string): Promise<VaultWalletImport>;
  deriveAccount(vaultId: string, index: number, reason: string): Promise<string>;
  createSilentKey(): Promise<string>;
  signTypedData(address: string, typedDataJson: string): Promise<Hex>;
  confirmAndSign(
    address: string,
    steps: VaultBatchStep[],
    pairing: VaultPairingContext | null,
  ): Promise<VaultStepSignature[]>;
  confirmUserPresence(reason: string): Promise<void>;
  beginBackupSession(vaultId: string, reason: string): Promise<BackupSession>;
  endBackupSession(sessionId: string): Promise<void>;
  listEntries(): Promise<VaultEntry[]>;
  /** 只查这一条静默档在不在（不列全库、不读 key blob、不弹认证）。 */
  hasSilentKey(address: string): Promise<boolean>;
  deleteKey(address: string, reason: string): Promise<void>;
  deleteSeed(vaultId: string, reason: string): Promise<void>;
  destroyWallet(vaultId: string, addresses: string[], reason: string): Promise<void>;
  destroyAll(reason: string): Promise<void>;
  beginKeyExportSession(address: string, reason: string): Promise<BackupSession>;
  copyKeyExportSession(sessionId: string): Promise<void>;
  cloudBackupAvailability(): Promise<NativeCloudBackupAvailability>;
  /** iOS 无授权概念，忽略 `interactive`。 */
  listCloudBackups(interactive: boolean): Promise<NativeCloudBackupListing>;
  enableCloudBackup(
    passwordHandle: string,
    wallets: NativeBackupWallet[],
    reason: string,
  ): Promise<{ joined: boolean }>;
  backUpWalletToCloud(wallet: NativeBackupWallet, reason: string): Promise<void>;
  queueCloudBackupEntries(wallets: NativeBackupWallet[]): Promise<void>;
  flushCloudBackupQueue(): Promise<NativeCloudBackupFlushed>;
  restoreCloudBackups(passwordHandle: string): Promise<NativeCloudRestoreAll>;
  /** iOS 无授权概念，忽略 `interactive`。 */
  deleteCloudBackup(vaultId: string, interactive: boolean): Promise<void>;
  disableCloudBackup(): Promise<void>;
  verifyBackupPassword(passwordHandle: string): Promise<void>;
  changeBackupPassword(currentHandle: string, nextHandle: string): Promise<void>;
  resetBackupPassword(
    passwordHandle: string,
    wallets: NativeBackupWallet[],
    reason: string,
  ): Promise<{ removedEntries: number; leftoverEntries: number }>;
  discardSecretInput(handle: string): Promise<void>;
  /** 只在 Debug 包存在（iOS Release 未注册 / Android Release 调用即抛）：自检页注入公开测试向量用。 */
  debugStageSecretInput?(kind: SecretInputKind, secret: string): Promise<string>;
}

const native = requireNativeModule<SiglaKeyVaultNativeModule>("SiglaKeyVault");

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toKeyVaultError(error);
  }
}

export const SiglaKeyVault = {
  getDeviceSecurity: () => call(() => native.getDeviceSecurity()),
  /** 原生生成助记词 + 派生 index-0 确认档 key；设备安全门不过即拒。 */
  createMnemonicWallet: (wordCount: 12 | 24) => call(() => native.createMnemonicWallet(wordCount)),
  /** `inputHandle` 来自原生助记词输入 view（JS 从不经手助记词）。 */
  importMnemonic: (inputHandle: string) => call(() => native.importMnemonic(inputHandle)),
  importPrivateKey: (inputHandle: string) => call(() => native.importPrivateKey(inputHandle)),
  /** 读 seed 要过 user presence；`reason` 是系统认证面上的说明文案。 */
  deriveAccount: (vaultId: string, index: number, reason: string) =>
    call(() => native.deriveAccount(vaultId, index, reason)),
  createSilentKey: () => call(() => native.createSilentKey()),
  /** 单签：只给静默档 key（agent 代签），确认档 key 一律 `ERR_VAULT_POLICY_REJECTED` / `ConfirmationRequired`。 */
  signTypedData: (address: string, typedDataJson: string) =>
    call(() => native.signTypedData(address, typedDataJson)),
  /**
   * 确认档唯一签名入口（iOS SIGLA-1502 / Android SIGLA-1503）：整批过 Rust 策略（拒 ⇒ 不亮确认面，`ERR_VAULT_POLICY_REJECTED`）→
   * 原生整屏确认面渲染每步 → 确认后一次 user presence → 整批签名同序返回。取消 ⇒ `ERR_VAULT_USER_CANCELED`；
   * 认证失败 / 锁定 ⇒ `ERR_VAULT_AUTH_FAILED`（锁定 detail `Lockout`）；确认面呈现不了 ⇒ `ERR_VAULT_INTERNAL`。
   * 扫码配对登录批可带 `pairing` 上下文，原生据此出配对样式一屏（见 `VaultPairingContext`）。
   */
  confirmAndSign: (address: string, steps: VaultBatchStep[], pairing?: VaultPairingContext) =>
    call(() => native.confirmAndSign(address, steps, pairing ?? null)),
  /** 只弹系统认证（生物识别或设备密码）、不碰任何 key：金库外签名器（Privy TEE）签 master 前的本机门。 */
  confirmUserPresence: (reason: string) => call(() => native.confirmUserPresence(reason)),
  /** 读 seed 过一次 user presence，开一段手抄备份会话（原生展示 / 校验 view 凭 id 取词）。 */
  beginBackupSession: (vaultId: string, reason: string) =>
    call(() => native.beginBackupSession(vaultId, reason)),
  /**
   * 读一把确认档 key 过一次 user presence，开一段私钥展示会话（导入私钥的手抄备份 / 单账户私钥导出，SIGLA-1485）。
   * 与助记词会话同一个会话表、同一组原生 view；静默档 key 拒（`ERR_VAULT_POLICY_REJECTED`）。
   */
  beginKeyExportSession: (address: string, reason: string) =>
    call(() => native.beginKeyExportSession(address, reason)),
  /**
   * 把私钥会话的 `0x…` 写进剪贴板（ADR-0213）：原生取秘密、私钥不过桥；iOS 本机 + 60 秒过期，Android 标敏感 + 60 秒后清。
   * 助记词会话拒（`ERR_VAULT_POLICY_REJECTED`）；会话过期 / 已结束 ⇒ `ERR_VAULT_INPUT_NOT_FOUND`。
   */
  copyKeyExportSession: (sessionId: string) => call(() => native.copyKeyExportSession(sessionId)),
  /** 结束会话：原生清零 seed 熵 / 私钥。重复结束不算错。 */
  endBackupSession: (sessionId: string) => call(() => native.endBackupSession(sessionId)),
  listEntries: () => call(() => native.listEntries()),
  /** 静默档槽位核对：只查这一条。全量 `listEntries` 在 iOS 真机上会被确认档 SEP 整批拒。 */
  hasSilentKey: (address: string) => call(() => native.hasSilentKey(address)),
  /** 确认档 key 删除要过 user presence（不可逆毁钥）；静默档不弹。不存在不算错。 */
  deleteKey: (address: string, reason: string) => call(() => native.deleteKey(address, reason)),
  /** 删 seed 要过 user presence。 */
  deleteSeed: (vaultId: string, reason: string) => call(() => native.deleteSeed(vaultId, reason)),
  /** 重置钱包：一次 user presence，删金库全部条目（seed / 确认档 / 静默档）。取消即什么都不删。 */
  destroyAll: (reason: string) => call(() => native.destroyAll(reason)),
  /** 销毁整个本地钱包：一次 user presence，删 `addresses` 这几把确认档 key 与 `vaultId` 的 seed。取消即什么都不删。 */
  destroyWallet: (vaultId: string, addresses: string[], reason: string) =>
    call(() => native.destroyWallet(vaultId, addresses, reason)),
  /** 云备份落点是否可用（不弹 UI）。 */
  cloudBackupAvailability: () => call(() => native.cloudBackupAvailability()),
  /** 云端清单（密钥文件在不在 + 条目明文头）；读不到即 reject（不返回空）。`interactive: false` = 后台核对，Android 缺授权不拉授权面。 */
  listCloudBackups: (interactive: boolean) => call(() => native.listCloudBackups(interactive)),
  /**
   * 打开 iCloud 开关（ADR-0183）：云端有密钥文件 ⇒ 用密码解开沿用；没有 ⇒ 原生生成备份密钥。一次 user presence 读出全部秘密、
   * 封装上传，本机钉公钥。密码句柄来自 `PasswordInputView`。
   */
  enableCloudBackup: (passwordHandle: string, wallets: NativeBackupWallet[], reason: string) =>
    call(() => native.enableCloudBackup(passwordHandle, wallets, reason)),
  /** 开关开着时补一个钱包：一次 user presence 读秘密，用钉住的公钥封装上传，不要密码。 */
  backUpWalletToCloud: (wallet: NativeBackupWallet, reason: string) =>
    call(() => native.backUpWalletToCloud(wallet, reason)),
  /** 把元数据重封排进本机待上传队列。不读秘密、不弹认证、不碰云端。 */
  queueCloudBackupEntries: (wallets: NativeBackupWallet[]) =>
    call(() => native.queueCloudBackupEntries(wallets)),
  /** 上传本机待上传队列（只搬封好的字节）；云端失败不 reject，没传成的在 `pending` 里。 */
  flushCloudBackupQueue: () => call(() => native.flushCloudBackupQueue()),
  /** 一次密码恢复全部；错误密码 / 篡改同一个 `ERR_VAULT_DECRYPTION_FAILED`，伪造条目跳过计数。 */
  restoreCloudBackups: (passwordHandle: string) =>
    call(() => native.restoreCloudBackups(passwordHandle)),
  /** 删云端这个钱包的备份（秘密 + 元数据，不碰本机金库）；`interactive: false` 缺授权不拉起授权面。 */
  deleteCloudBackup: (vaultId: string, interactive: boolean) =>
    call(() => native.deleteCloudBackup(vaultId, interactive)),
  /** 关闭 App 级云备份开关：删云端全部备份文件（条目在先、密钥文件最后），再删本机备份密钥。不读秘密、不弹认证。 */
  disableCloudBackup: () => call(() => native.disableCloudBackup()),
  /** 验证备份密码：解开云端密钥文件并核对是本机钉住的那套；不读秘密、不弹认证、不写云端。 */
  verifyBackupPassword: (passwordHandle: string) =>
    call(() => native.verifyBackupPassword(passwordHandle)),
  /** 修改备份密码：先判新密码策略，再用当前密码解开、新密码重封密钥文件写回；条目不动。 */
  changeBackupPassword: (currentHandle: string, nextHandle: string) =>
    call(() => native.changeBackupPassword(currentHandle, nextHandle)),
  /**
   * 忘记密码重置：新的一套备份密钥，一次 user presence 重封本机全部条目——先覆盖（新密钥文件最后写），后删仅云端有且解不开的
   * 旧文件。
   */
  resetBackupPassword: (passwordHandle: string, wallets: NativeBackupWallet[], reason: string) =>
    call(() => native.resetBackupPassword(passwordHandle, wallets, reason)),
  /** 释放密码句柄（借用语义：开开关 / 恢复都不消耗句柄）。 */
  discardSecretInput: (handle: string) => call(() => native.discardSecretInput(handle)),
  /**
   * 建号即登录（SIG-232，ADR-0362）：一次建号确认面换 Sigla 登录预授权，凭它签 SIWE 不再弹确认面。原生没有这组方法
   * （Android）⇒ undefined，壳按 Chats 门兜底。见 ./signInPreauthorization。
   */
  signInPreauthorization: createSignInPreauthorization(native),
  /** Debug 包才有；Release 返回 undefined。 */
  debugStageSecretInput: native.debugStageSecretInput
    ? (kind: SecretInputKind, secret: string) =>
        call(() => native.debugStageSecretInput!(kind, secret))
    : undefined,
};
