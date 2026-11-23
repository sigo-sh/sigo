import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";
import type {
  BackupWalletRecord,
  BatchStep,
  BatchStepSignature,
  CloudBackupAvailability,
  CloudBackupUnavailableReason,
  DeviceSecurityPolicy,
  EvmTransactionRequest,
  KeyVault,
  TypedDataPayload,
  VaultKey,
} from "@sigla/wallet";

import {
  SiglaKeyVault,
  type NativeBackupWallet,
  type NativeCloudBackupQueueEntry,
  type VaultBatchStep,
  type VaultEvmTransaction,
  type VaultStepSignature,
} from "./SiglaKeyVault";

// contexts/wallet 的 `KeyVault` + `DeviceSecurityPolicy` adapter：把 port 的形状翻成原生模块的调用。
// 只做三件事——系统认证面文案（`reason`）由壳注入、地址统一小写、bigint 转十进制字符串过桥；不加任何逻辑。

/**
 * 系统认证面上的说明文案（壳按当前语言注入）。静默档操作原生会忽略。确认档签名不在此列：`confirmAndSign` 的确认面与
 * 认证文案由原生自持（编译期 codegen，SIGLA-1501），不经 JS。
 */
export interface KeyVaultAuthReasons {
  readonly deriveAccount: string;
  readonly remove: string;
  /** 删除整个本地钱包（一次认证销毁全部 key 与 seed）。 */
  readonly destroyWallet: string;
  /** 重置钱包（一次认证清空金库全部条目）。 */
  readonly destroyAll: string;
  /** 读 seed / 私钥做加密云备份（打开开关一次读全部 / 开着时补一个钱包）。 */
  readonly createCloudBackup: string;
}

export interface NativeKeyVault {
  readonly keyVault: KeyVault;
  readonly deviceSecurity: DeviceSecurityPolicy;
}

/** 新建助记词的词数：12 词（128-bit 熵），与主流自托管钱包一致。 */
const MNEMONIC_WORD_COUNT = 12;

/** 原生回来的地址：校验形状 + 小写归一（port 契约）。 */
function vaultAddress(value: string): Address {
  return normalizeAddress(asAddress(value));
}

/** typed data 过桥序列化：uint256 等可能是 bigint，`JSON.stringify` 遇到会抛——转十进制字符串（Rust 侧按数值串解析）。 */
function typedDataJson(typedData: TypedDataPayload): string {
  return JSON.stringify(typedData, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
}

function toNativeTransaction(transaction: EvmTransactionRequest): VaultEvmTransaction {
  return {
    chainId: String(transaction.chainId),
    nonce: String(transaction.nonce),
    gasLimit: transaction.gas.toString(),
    maxFeePerGas: transaction.maxFeePerGas.toString(),
    maxPriorityFeePerGas: transaction.maxPriorityFeePerGas.toString(),
    to: transaction.to,
    value: transaction.value.toString(),
    data: transaction.data,
  };
}

function toNativeStep(step: BatchStep): VaultBatchStep {
  switch (step.kind) {
    case "typedData":
      return { kind: "typedData", typedDataJson: typedDataJson(step.typedData) };
    case "botAgentApproval":
      return {
        kind: "botAgentApproval",
        typedDataJson: typedDataJson(step.typedData),
        authorizationJson: step.attestation.authorizationJson,
        attestation: step.attestation.attestation,
      };
    case "evmTransaction":
      return { kind: "evmTransaction", transaction: toNativeTransaction(step.transaction) };
    case "cctpDepositIntent": {
      const { intent } = step;
      return {
        kind: "cctpDepositIntent",
        intent: {
          chainId: String(intent.chainId),
          amount: intent.amount.toString(),
          maxFee: intent.maxFee.toString(),
          nonce: String(intent.nonce),
          gasLimit: intent.gas.toString(),
          maxFeePerGas: intent.maxFeePerGas.toString(),
          maxPriorityFeePerGas: intent.maxPriorityFeePerGas.toString(),
        },
      };
    }
  }
}

function fromNativeSignature(signature: VaultStepSignature): BatchStepSignature {
  switch (signature.kind) {
    case "typedData":
      return { kind: "typedData", signature: signature.signature };
    case "evmTransaction":
      return {
        kind: "transaction",
        rawTransaction: signature.rawTransaction,
        hash: signature.hash,
      };
    case "personalMessage":
      // port 的 `BatchStep` 没有登录步骤（SIGLA-1630 只在原生门面开放），原生回这一种 = 桥契约破了
      throw new Error("KeyVault: confirmAndSign returned a login signature for a port batch");
  }
}

const UNAVAILABLE_REASONS: Readonly<Record<string, CloudBackupUnavailableReason>> = {
  NoAccount: "noAccount",
  AuthRequired: "authRequired",
};

function toAvailability(
  native: Awaited<ReturnType<typeof SiglaKeyVault.cloudBackupAvailability>>,
): CloudBackupAvailability {
  if (native.available) return { available: true, provider: native.provider };
  return { available: false, reason: UNAVAILABLE_REASONS[native.reason] ?? "unsupported" };
}

/** 元数据过桥：可选字段一律给 `null`（Expo Record 的可选字段收 null）。 */
function toNativeWallet(wallet: BackupWalletRecord): NativeBackupWallet {
  return {
    vaultId: wallet.vaultId,
    kind: wallet.kind,
    walletName: wallet.walletName ?? null,
    accounts: wallet.accounts.map((account) => ({
      index: account.index,
      name: account.name ?? null,
      hidden: account.hidden,
    })),
  };
}

export function createNativeKeyVault(reasons: KeyVaultAuthReasons): NativeKeyVault {
  const keyVault: KeyVault = {
    async createMnemonic() {
      const created = await SiglaKeyVault.createMnemonicWallet(MNEMONIC_WORD_COUNT);
      return {
        vaultId: vaultAddress(created.vaultId),
        address: vaultAddress(created.address),
        backupQueued: created.backupQueued,
      };
    },
    async importMnemonic(handle) {
      const imported = await SiglaKeyVault.importMnemonic(handle);
      return {
        ...imported,
        vaultId: vaultAddress(imported.vaultId),
        address: vaultAddress(imported.address),
      };
    },
    async importPrivateKey(handle) {
      const imported = await SiglaKeyVault.importPrivateKey(handle);
      return {
        ...imported,
        vaultId: vaultAddress(imported.vaultId),
        address: vaultAddress(imported.address),
      };
    },
    async deriveAccount(vaultId, index) {
      return vaultAddress(await SiglaKeyVault.deriveAccount(vaultId, index, reasons.deriveAccount));
    },
    // 平台原生没有建号登录预授权（Android）⇒ 不提供，wallet 退回普通派生（ADR-0362 决定 4）
    ...(SiglaKeyVault.signInPreauthorization !== undefined && {
      async deriveAccountWithSignIn(vaultId: Address, index: number) {
        const derived = await SiglaKeyVault.signInPreauthorization!.deriveAccount(vaultId, index);
        return {
          address: vaultAddress(derived.address),
          signInAuthorized: derived.signInAuthorized,
        };
      },
    }),
    async createSilentKey() {
      return vaultAddress(await SiglaKeyVault.createSilentKey());
    },
    signTypedData: (signer, typedData) =>
      SiglaKeyVault.signTypedData(signer, typedDataJson(typedData)),
    async confirmAndSign(signer, batch, requester) {
      // 电脑待签请求的非签名上下文走原生 `pairing` 入参（ADR-0250 §5），原生只渲染成「电脑上报」发起方卡
      const steps = batch.map(toNativeStep);
      const signatures =
        requester === undefined
          ? await SiglaKeyVault.confirmAndSign(signer, steps)
          : await SiglaKeyVault.confirmAndSign(signer, steps, requester);
      // 原生同序返回整批；条数不符 = 桥契约破了，宁可整批作废也不错位广播。
      if (signatures.length !== batch.length) {
        throw new Error("KeyVault: confirmAndSign returned a mismatched batch");
      }
      return signatures.map(fromNativeSignature);
    },
    async listAccounts() {
      const entries = await SiglaKeyVault.listEntries();
      return entries.flatMap((entry): VaultKey[] =>
        entry.kind === "seed"
          ? []
          : [
              {
                address: vaultAddress(entry.id),
                tier: entry.kind === "master" ? "confirmed" : "silent",
              },
            ],
      );
    },
    hasSilentKey(address) {
      return SiglaKeyVault.hasSilentKey(normalizeAddress(address));
    },
    remove: (target) => SiglaKeyVault.deleteKey(target, reasons.remove),
    destroyAll: () => SiglaKeyVault.destroyAll(reasons.destroyAll),
    destroyWallet: (vaultId, addresses) =>
      SiglaKeyVault.destroyWallet(vaultId, [...addresses], reasons.destroyWallet),
    async securityLevel() {
      return (await SiglaKeyVault.getDeviceSecurity()).securityLevel;
    },
    async cloudBackupAvailability() {
      return toAvailability(await SiglaKeyVault.cloudBackupAvailability());
    },
    async listCloudBackups({ interactive }) {
      const listing = await SiglaKeyVault.listCloudBackups(interactive);
      return {
        provider: listing.provider,
        keyFile: listing.keyFile,
        entries: listing.entries.map((entry) => ({
          ...entry,
          vaultId: vaultAddress(entry.vaultId),
        })),
      };
    },
    enableCloudBackup: (password, wallets) =>
      SiglaKeyVault.enableCloudBackup(
        password,
        wallets.map(toNativeWallet),
        reasons.createCloudBackup,
      ),
    backUpWalletToCloud: (wallet) =>
      SiglaKeyVault.backUpWalletToCloud(toNativeWallet(wallet), reasons.createCloudBackup),
    queueCloudBackupEntries: ({ wallets }) =>
      SiglaKeyVault.queueCloudBackupEntries(wallets.map(toNativeWallet)),
    async flushCloudBackupQueue() {
      const flushed = await SiglaKeyVault.flushCloudBackupQueue();
      const entry = (queued: NativeCloudBackupQueueEntry) => ({
        vaultId: vaultAddress(queued.vaultId),
        kind: queued.kind,
        removal: queued.removal,
      });
      return { uploaded: flushed.uploaded.map(entry), pending: flushed.pending.map(entry) };
    },
    async restoreCloudBackups(password) {
      const restored = await SiglaKeyVault.restoreCloudBackups(password);
      return {
        wallets: restored.wallets.map((wallet) => ({
          vaultId: vaultAddress(wallet.vaultId),
          kind: wallet.kind,
          alreadyExisted: wallet.alreadyExisted,
          walletName: wallet.walletName,
          accounts: wallet.accounts.map((account) => ({
            index: account.index,
            address: vaultAddress(account.address),
            name: account.name,
            hidden: account.hidden,
          })),
        })),
        rejectedEntries: restored.rejectedEntries,
      };
    },
    deleteCloudBackup: (vaultId, { interactive }) =>
      SiglaKeyVault.deleteCloudBackup(vaultId, interactive),
    disableCloudBackup: () => SiglaKeyVault.disableCloudBackup(),
    verifyBackupPassword: (password) => SiglaKeyVault.verifyBackupPassword(password),
    changeBackupPassword: (current, next) => SiglaKeyVault.changeBackupPassword(current, next),
    resetBackupPassword: (password, wallets) =>
      SiglaKeyVault.resetBackupPassword(
        password,
        wallets.map(toNativeWallet),
        reasons.createCloudBackup,
      ),
    discardSecretInput: (handle) => SiglaKeyVault.discardSecretInput(handle),
  };

  const deviceSecurity: DeviceSecurityPolicy = {
    async passcodeSet() {
      return (await SiglaKeyVault.getDeviceSecurity()).passcodeSet;
    },
  };

  return { keyVault, deviceSecurity };
}
