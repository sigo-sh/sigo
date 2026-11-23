// 内存 fake 密钥金库（`KeyVault` + `DeviceSecurityPolicy`）。行为对齐原生模块的可观察契约：
// 设备安全门双判（JS 判过之后金库自己再拒）、秘密输入句柄一次性、seed 与派生 key 分开存、
// 同一把 key 永不跨档、删不存在的条目不算错。签名是真签（viem，公开测试助记词 / 随机私钥），
// 下游可以 `verifyTypedData` / `recoverTransactionAddress` 验签。每次调用连同所用 key 的档记进 `calls`。
// 云备份（ADR-0183）：`FakeCloud` 是独立于金库实例的「云端」——同一个 cloud 交给另一只新建的 fake 金库，即模拟
// 「卸载重装 / 换机后从云端恢复」。备份密钥是一个 id：密钥文件记着它和密码，条目记着封给谁、谁签的，本机「钉住」的是它；
// 失败契约（弱密码 / 错误密码与篡改同一个错 / 伪造条目被拒）与原生一致。
// 静默入备份（ADR-0183 决策 3 / 4）：开关开着时新建 / 导入的秘密当场封进本机待上传队列，元数据经
// `queueCloudBackupEntries` 排队，`flushCloudBackupQueue` 只搬封好的条目。会弹系统认证面的调用计进 `userPresencePrompts`。
import { keccak256, type TypedDataDefinition } from "viem";
import {
  english,
  generateMnemonic,
  generatePrivateKey,
  mnemonicToAccount,
  privateKeyToAccount,
  type LocalAccount,
} from "viem/accounts";

import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import { KeyVaultError, type KeyVaultErrorCode } from "../application/keyVaultError";
import type {
  BatchRequester,
  BatchStep,
  BatchStepSignature,
  CloudBackupAvailability,
  CloudBackupEntry,
  CloudBackupFlushed,
  CloudBackupQueueEntry,
  CloudBackupReset,
  CloudBackupRestored,
  DeviceSecurityPolicy,
  EvmTransactionRequest,
  Hex,
  KeyVault,
  RestoredBackupWallet,
  SecretInputHandle,
  TypedDataPayload,
  VaultKey,
  VaultKeyTier,
  VaultWalletCreated,
  VaultWalletImported,
} from "../application/ports";
import type { BackupWalletRecord } from "../domain/backupMetadata";
import type { VaultSecurityLevel } from "../domain/deviceSecurity";

export type SecretInputKind = "mnemonic" | "privateKey" | "backupPassword";

/**
 * 云端里的一个条目。「封装」只是带上封给哪套备份密钥（`sealedFor`）、由哪套签名（`signedBy`）——真实条目是 HPKE 封给钉住的
 * 加密公钥 + Ed25519 签名；fake 据这两个标记复现「验签 / 解封不过即被拒」的契约。
 */
export interface FakeCloudFile {
  readonly entry: CloudBackupEntry;
  readonly sealedFor: string;
  /** `undefined` = 没有合法签名（攻击者只拿到了加密公钥，伪造条目）。 */
  readonly signedBy: string | undefined;
  readonly payload:
    | { readonly kind: "seed"; readonly phrase: string }
    | { readonly kind: "importedKey"; readonly privateKey: Hex }
    | { readonly kind: "walletMetadata"; readonly record: BackupWalletRecord };
}

/** 云端的密钥文件：`password` 明文存着只为 fake 比对——真实密钥文件里只有 Argon2id 派生的密钥能解开。 */
export interface FakeKeyFile {
  readonly keysId: string;
  readonly password: string;
}

export interface FakeCloud {
  availability(): CloudBackupAvailability;
  setAvailability(availability: CloudBackupAvailability): void;
  /** 下一次读清单以 `ERR_VAULT_CLOUD_IO` 失败（离线 / 下载超时）。 */
  failNextList(): void;
  /** 下一次写云端以 `ERR_VAULT_CLOUD_IO` 失败（上传中断）。 */
  failNextWrite(): void;
  /** 再成功写 `count` 个文件后，下一次写以 `ERR_VAULT_CLOUD_IO` 失败（逐条上传途中断网）。 */
  failWriteAfter(count: number): void;
  /** 下一次删云端文件以 `ERR_VAULT_CLOUD_IO` 失败（离线）；整批删除删到一半时失败（先删掉第一个文件）。 */
  failNextDelete(): void;
  keyFile(): FakeKeyFile | undefined;
  files(): readonly FakeCloudFile[];
  /** 模拟用户在系统设置里删掉某个钱包的云端条目（秘密 + 元数据）。 */
  delete(vaultId: Address): void;
  /** 模拟用户删掉密钥文件。 */
  deleteKeyFile(): void;
  /**
   * 模拟攻击者往云端塞一条秘密条目：封给当前密钥文件那套加密公钥（公钥谁都拿得到），却没有合法签名。
   * `phrase` 是攻击者控制的助记词。
   */
  forgeSeedEntry(phrase: string): Address;
  /** 内部：金库读写。 */
  readonly store: Map<string, FakeCloudFile>;
  setKeyFile(keyFile: FakeKeyFile): void;
  takeListFailure(): boolean;
  takeWriteFailure(): boolean;
  takeDeleteFailure(): boolean;
}

/** 条目在云端的槽位：一个本地钱包两个（秘密 / 元数据）。 */
function slotOf(entry: CloudBackupEntry): string {
  const slot = entry.kind === "walletMetadata" ? "wallet" : "secret";
  return `${slot}:${normalizeAddress(entry.vaultId)}`;
}

export function createFakeCloud(
  availability: CloudBackupAvailability = { available: true, provider: "icloud" },
): FakeCloud {
  let current = availability;
  let failList = false;
  let failWrite = false;
  let writesBeforeFailure: number | undefined;
  let failDelete = false;
  let keyFile: FakeKeyFile | undefined;
  const store = new Map<string, FakeCloudFile>();
  return {
    availability: () => current,
    setAvailability(next) {
      current = next;
    },
    failNextList() {
      failList = true;
    },
    failNextWrite() {
      failWrite = true;
    },
    failWriteAfter(count) {
      writesBeforeFailure = count;
    },
    failNextDelete() {
      failDelete = true;
    },
    keyFile: () => keyFile,
    files: () => [...store.values()],
    delete(vaultId) {
      store.delete(`secret:${normalizeAddress(vaultId)}`);
      store.delete(`wallet:${normalizeAddress(vaultId)}`);
    },
    deleteKeyFile() {
      keyFile = undefined;
    },
    forgeSeedEntry(phrase) {
      if (keyFile === undefined) throw new Error("fake cloud: no key file to forge against");
      const vaultId = accountAddress(mnemonicToAccount(phrase, { addressIndex: 0 }));
      const file: FakeCloudFile = {
        entry: { vaultId, kind: "seed", sealedAt: Date.now() },
        sealedFor: keyFile.keysId,
        signedBy: undefined,
        payload: { kind: "seed", phrase },
      };
      store.set(slotOf(file.entry), file);
      return vaultId;
    },
    store,
    setKeyFile(next) {
      keyFile = next;
    },
    takeListFailure() {
      const fail = failList;
      failList = false;
      return fail;
    },
    takeWriteFailure() {
      if (writesBeforeFailure !== undefined) {
        if (writesBeforeFailure === 0) {
          writesBeforeFailure = undefined;
          return true;
        }
        writesBeforeFailure -= 1;
        return false;
      }
      const fail = failWrite;
      failWrite = false;
      return fail;
    },
    takeDeleteFailure() {
      const fail = failDelete;
      failDelete = false;
      return fail;
    },
  };
}

/** fake 的密码策略替身：≥ 9 字符且不是同一个字符重复（真判官是原生 Rust 的 zxcvbn ≥ 3）。 */
function fakePasswordAcceptable(password: string): boolean {
  return [...password].length >= 9 && !/^(.)\1*$/u.test(password);
}

/** 每次调用的记录；签名类调用带上所用 key 的档。 */
export type KeyVaultCall =
  | { readonly method: "createMnemonic" }
  | { readonly method: "importMnemonic"; readonly handle: SecretInputHandle }
  | { readonly method: "importPrivateKey"; readonly handle: SecretInputHandle }
  | { readonly method: "deriveAccount"; readonly vaultId: Address; readonly index: number }
  | { readonly method: "createSilentKey" }
  | {
      readonly method: "signTypedData";
      readonly address: Address;
      readonly tier: VaultKeyTier | undefined;
      readonly typedData: TypedDataPayload;
    }
  | {
      readonly method: "confirmAndSign";
      readonly address: Address;
      readonly tier: VaultKeyTier | undefined;
      /** 整批原样（一次调用 = 一面原生确认 + 一次 user presence）。 */
      readonly batch: readonly BatchStep[];
      /** 电脑待签请求的非签名上下文（有才带）。 */
      readonly requester?: BatchRequester;
    }
  | { readonly method: "listAccounts" }
  | { readonly method: "hasSilentKey"; readonly address: Address }
  | { readonly method: "remove"; readonly address: Address }
  | {
      readonly method: "destroyWallet";
      readonly vaultId: Address;
      readonly addresses: readonly Address[];
    }
  | { readonly method: "destroyAll" }
  | { readonly method: "securityLevel" }
  | { readonly method: "cloudBackupAvailability" }
  | { readonly method: "listCloudBackups"; readonly interactive: boolean }
  | {
      readonly method: "enableCloudBackup";
      readonly password: SecretInputHandle;
      readonly wallets: readonly BackupWalletRecord[];
    }
  | { readonly method: "backUpWalletToCloud"; readonly wallet: BackupWalletRecord }
  | {
      readonly method: "queueCloudBackupEntries";
      readonly wallets: readonly BackupWalletRecord[];
    }
  | { readonly method: "flushCloudBackupQueue" }
  | { readonly method: "restoreCloudBackups"; readonly password: SecretInputHandle }
  | {
      readonly method: "deleteCloudBackup";
      readonly vaultId: Address;
      readonly interactive: boolean;
    }
  | { readonly method: "disableCloudBackup" }
  | { readonly method: "verifyBackupPassword"; readonly password: SecretInputHandle }
  | {
      readonly method: "changeBackupPassword";
      readonly current: SecretInputHandle;
      readonly next: SecretInputHandle;
    }
  | {
      readonly method: "resetBackupPassword";
      readonly password: SecretInputHandle;
      readonly wallets: readonly BackupWalletRecord[];
    }
  | { readonly method: "discardSecretInput"; readonly handle: SecretInputHandle };

export type KeyVaultMethod = KeyVaultCall["method"];

export interface FakeKeyVaultOptions {
  /** 设备已设锁屏密码；默认 true。 */
  readonly passcodeSet?: boolean;
  /** 默认 `tee`（iOS 实机报的档）。 */
  readonly securityLevel?: VaultSecurityLevel;
  /** `createMnemonic` 依次取用的助记词；取完后随机生成。传固定助记词可得确定的地址。 */
  readonly mnemonics?: readonly string[];
  /**
   * 签名策略表替身：给定 typed data 应由哪一档的 key 签；`undefined` = 策略表外（拒签）。
   * 不传 = 不分类：静默档单签与确认档批签都放行（本 context 不知道哪类签名落哪一档，分类由下游按自己的协议注入）。
   */
  readonly requiredTier?: (typedData: TypedDataPayload) => VaultKeyTier | undefined;
  /** 云端；不传 = 一个新的、可用的空 iCloud。多只金库共享同一个 cloud ⇒ 模拟重装 / 换机后恢复。 */
  readonly cloud?: FakeCloud;
}

export interface FakeDeviceSecurityPolicy extends DeviceSecurityPolicy {
  setPasscodeSet(value: boolean): void;
}

export interface FakeKeyVault extends KeyVault {
  /** 与金库共享同一份设备状态：关掉锁屏后金库自己也会拒建。 */
  readonly deviceSecurity: FakeDeviceSecurityPolicy;
  readonly calls: readonly KeyVaultCall[];
  callsOf<M extends KeyVaultMethod>(method: M): readonly Extract<KeyVaultCall, { method: M }>[];
  /** 模拟原生输入 view：秘密留在金库侧，JS 只拿一次性句柄。 */
  stageSecretInput(kind: SecretInputKind, secret: string): SecretInputHandle;
  setSecurityLevel(level: VaultSecurityLevel): void;
  /** 下一次调用 `method` 以该错误码 reject（如 `ERR_VAULT_USER_CANCELED` 模拟用户取消认证）。 */
  failNext(method: KeyVaultMethod, code: KeyVaultErrorCode, detail?: string): void;
  hasSeed(vaultId: Address): boolean;
  keyTier(address: Address): VaultKeyTier | undefined;
  /** 本机钉着哪套备份密钥（开关开过 / 恢复过）；`undefined` = 没有。 */
  backupKeysId(): string | undefined;
  /** 至今弹过几次系统认证面（user presence）。 */
  userPresencePrompts(): number;
  /** 本机待上传队列（按排队先后）。 */
  cloudBackupQueue(): readonly CloudBackupQueueEntry[];
  readonly cloud: FakeCloud;
}

type StoredWallet = Omit<VaultWalletImported, "backupQueued">;

interface StoredKey {
  readonly tier: VaultKeyTier;
  readonly account: LocalAccount;
}

const ENGLISH_WORDS: ReadonlySet<string> = new Set(english);
/** 原子批签步数上限（= Rust `prepare_batch` 的 4 步）。 */
const MAX_BATCH_STEPS = 4;
/**
 * fake 的 CCTP 意图落点：真金库按 chainId 取本网 CCTP extension 并在原生侧组装 calldata；fake 不认网络，
 * 只把意图的 nonce / gas 三项原样签进一笔发往此占位地址的交易，供下游验「签名者 + 链上状态原样」。
 */
const FAKE_CCTP_EXTENSION: Address = "0x00000000000000000000000000000000000cc7b0";
const PRIVATE_KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;

function isPlausibleMnemonic(phrase: string): boolean {
  const words = phrase.trim().split(/\s+/);
  return (
    (words.length === 12 || words.length === 24) && words.every((word) => ENGLISH_WORDS.has(word))
  );
}

function policyRejected(detail: string): KeyVaultError {
  return new KeyVaultError("ERR_VAULT_POLICY_REJECTED", "rejected by signing policy", detail);
}

function settle<T>(run: () => T): Promise<T> {
  return new Promise((resolve) => resolve(run()));
}

function accountAddress(account: LocalAccount): Address {
  return normalizeAddress(account.address);
}

/** 备份密钥 id 的序号：跨金库实例全局递增——共享同一个云端的两台设备各自生成的密钥不能撞 id。 */
let keysSeq = 0;

export function createFakeKeyVault(options: FakeKeyVaultOptions = {}): FakeKeyVault {
  let passcodeSet = options.passcodeSet ?? true;
  let securityLevel = options.securityLevel ?? "tee";
  const queuedMnemonics = [...(options.mnemonics ?? [])];
  const cloud = options.cloud ?? createFakeCloud();
  const seeds = new Map<Address, string>();
  /** 导入私钥的原文（备份要用；LocalAccount 取不回私钥）。 */
  const importedKeys = new Map<Address, Hex>();
  const keys = new Map<Address, StoredKey>();
  const inputs = new Map<SecretInputHandle, { kind: SecretInputKind; secret: string }>();
  const failures = new Map<KeyVaultMethod, KeyVaultError>();
  const calls: KeyVaultCall[] = [];
  let inputSeq = 0;
  /** 本机钉住的那套备份密钥（原生：Keychain 里的公钥 + 签名私钥）。 */
  let pinnedKeysId: string | undefined;
  /** 本机待上传队列：云端槽位 → 写入（封好的文件）或删除。同一槽位后排的覆盖先排的。 */
  const outbox = new Map<
    string,
    { readonly entry: CloudBackupQueueEntry; readonly file: FakeCloudFile | undefined }
  >();
  let presencePrompts = 0;

  function promptUserPresence(): void {
    presencePrompts += 1;
  }

  /** 开关开着且秘密是新落金库的：趁秘密在手当场封进队列（原生同：不再读一次秘密）。 */
  function queueNewSecret(imported: StoredWallet): boolean {
    if (pinnedKeysId === undefined || imported.alreadyExisted) return false;
    const phrase = seeds.get(imported.vaultId);
    const privateKey = importedKeys.get(imported.vaultId);
    const payload: FakeCloudFile["payload"] =
      phrase === undefined
        ? { kind: "importedKey", privateKey: privateKey as Hex }
        : { kind: "seed", phrase };
    enqueue(sealedFile(payload, pinnedKeysId, imported.vaultId));
    return true;
  }

  function enqueue(file: FakeCloudFile): void {
    const slot = slotOf(file.entry);
    outbox.delete(slot);
    outbox.set(slot, {
      entry: { vaultId: file.entry.vaultId, kind: file.entry.kind, removal: false },
      file,
    });
  }

  function dropQueued(vaultId: Address): void {
    outbox.delete(`secret:${vaultId}`);
    outbox.delete(`wallet:${vaultId}`);
  }

  function enter(call: KeyVaultCall): void {
    calls.push(call);
    const failure = failures.get(call.method);
    if (failure) {
      failures.delete(call.method);
      throw failure;
    }
  }

  function assertDeviceSecure(): void {
    if (!passcodeSet)
      throw new KeyVaultError("ERR_VAULT_DEVICE_NOT_SECURE", "device passcode is not set");
    if (securityLevel === "softwareRefused") {
      throw new KeyVaultError(
        "ERR_VAULT_SECURITY_LEVEL_REFUSED",
        "no hardware-backed key protection",
      );
    }
  }

  /** 助记词 / 私钥句柄取即删；备份密码句柄是「借用」（与原生同），直到 `discardSecretInput`。 */
  function takeInput(handle: SecretInputHandle, kind: SecretInputKind): string {
    const input = inputs.get(handle);
    if (kind !== "backupPassword") inputs.delete(handle);
    if (input?.kind !== kind)
      throw new KeyVaultError("ERR_VAULT_INPUT_NOT_FOUND", "secret input not found");
    return input.secret;
  }

  function storeMnemonic(phrase: string): StoredWallet {
    const account0 = mnemonicToAccount(phrase, { addressIndex: 0 });
    const vaultId = accountAddress(account0);
    const alreadyExisted = seeds.has(vaultId);
    if (!alreadyExisted) seeds.set(vaultId, phrase);
    if (!keys.has(vaultId)) keys.set(vaultId, { tier: "confirmed", account: account0 });
    return { vaultId, address: vaultId, alreadyExisted };
  }

  function storePrivateKey(privateKey: Hex): StoredWallet {
    const account = privateKeyToAccount(privateKey);
    const address = accountAddress(account);
    const alreadyExisted = keys.has(address);
    if (!alreadyExisted) keys.set(address, { tier: "confirmed", account });
    importedKeys.set(address, privateKey);
    return { vaultId: address, address, alreadyExisted };
  }

  function requireCloud(): void {
    const availability = cloud.availability();
    if (availability.available) return;
    const detail = {
      noAccount: "NoAccount",
      unsupported: "Unsupported",
      authRequired: "AuthRequired",
    }[availability.reason];
    throw new KeyVaultError("ERR_VAULT_CLOUD_UNAVAILABLE", "cloud backup is not available", detail);
  }

  function keyFor(address: Address): StoredKey {
    const key = keys.get(normalizeAddress(address));
    if (!key) throw new KeyVaultError("ERR_VAULT_KEY_NOT_FOUND", "key not found");
    return key;
  }

  /** 策略表替身对 typed data 的裁决：表外 ⇒ `UnknownType`，档不符 ⇒ `TierMismatch`。 */
  function assertTier(typedData: TypedDataPayload, tier: VaultKeyTier): void {
    if (!options.requiredTier) return;
    const required = options.requiredTier(typedData);
    if (required === undefined) throw policyRejected("UnknownType");
    if (required !== tier) throw policyRejected("TierMismatch");
  }

  function signTyped(key: StoredKey, typedData: TypedDataPayload): Promise<Hex> {
    // viem 自己从 domain 推 EIP712Domain，types 里带了要剔掉。
    const { EIP712Domain: _domain, ...types } = typedData.types;
    return key.account.signTypedData({
      domain: typedData.domain,
      types,
      primaryType: typedData.primaryType,
      message: typedData.message,
    } as unknown as TypedDataDefinition);
  }

  async function signTransaction(
    key: StoredKey,
    transaction: EvmTransactionRequest,
  ): Promise<BatchStepSignature> {
    const rawTransaction = await key.account.signTransaction({ type: "eip1559", ...transaction });
    return { kind: "transaction", rawTransaction, hash: keccak256(rawTransaction) };
  }

  function signStep(key: StoredKey, step: BatchStep): Promise<BatchStepSignature> {
    switch (step.kind) {
      // botAgentApproval：替身不验 attestation（验签与登记表在 Rust，`tests/bot_authorization.rs`），只照签 approveAgent
      case "typedData":
      case "botAgentApproval":
        return signTyped(key, step.typedData).then((signature) => ({
          kind: "typedData",
          signature,
        }));
      case "evmTransaction":
        return signTransaction(key, step.transaction);
      case "cctpDepositIntent": {
        const { intent } = step;
        return signTransaction(key, {
          chainId: intent.chainId,
          nonce: intent.nonce,
          gas: intent.gas,
          maxFeePerGas: intent.maxFeePerGas,
          maxPriorityFeePerGas: intent.maxPriorityFeePerGas,
          to: FAKE_CCTP_EXTENSION,
          value: 0n,
          data: "0x",
        });
      }
    }
  }

  const deviceSecurity: FakeDeviceSecurityPolicy = {
    passcodeSet: () => Promise.resolve(passcodeSet),
    setPasscodeSet(value) {
      passcodeSet = value;
    },
  };

  // 同步 throw 一律经 `settle` 以 reject 形态交出，与原生 Promise 契约一致。
  return {
    deviceSecurity,
    calls,
    callsOf: <M extends KeyVaultMethod>(method: M) =>
      calls.filter((call): call is Extract<KeyVaultCall, { method: M }> => call.method === method),
    stageSecretInput(kind, secret) {
      inputSeq += 1;
      const handle = `fake-input-${inputSeq}`;
      inputs.set(handle, { kind, secret });
      return handle;
    },
    setSecurityLevel(level) {
      securityLevel = level;
    },
    failNext(method, code, detail) {
      failures.set(method, new KeyVaultError(code, `fake ${method} failure`, detail));
    },
    hasSeed: (vaultId) => seeds.has(normalizeAddress(vaultId)),
    keyTier: (address) => keys.get(normalizeAddress(address))?.tier,
    backupKeysId: () => pinnedKeysId,
    userPresencePrompts: () => presencePrompts,
    cloudBackupQueue: () => [...outbox.values()].map(({ entry }) => entry),

    createMnemonic(): Promise<VaultWalletCreated> {
      return settle(() => {
        enter({ method: "createMnemonic" });
        assertDeviceSecure();
        const phrase = queuedMnemonics.shift() ?? generateMnemonic(english);
        const stored = storeMnemonic(phrase);
        return {
          vaultId: stored.vaultId,
          address: stored.address,
          backupQueued: queueNewSecret(stored),
        };
      });
    },

    importMnemonic(handle) {
      return settle(() => {
        enter({ method: "importMnemonic", handle });
        assertDeviceSecure();
        const phrase = takeInput(handle, "mnemonic");
        if (!isPlausibleMnemonic(phrase))
          throw new KeyVaultError("ERR_VAULT_INVALID_MNEMONIC", "invalid mnemonic");
        const stored = storeMnemonic(phrase.trim());
        return { ...stored, backupQueued: queueNewSecret(stored) };
      });
    },

    importPrivateKey(handle) {
      return settle(() => {
        enter({ method: "importPrivateKey", handle });
        assertDeviceSecure();
        const secret = takeInput(handle, "privateKey");
        if (!PRIVATE_KEY_PATTERN.test(secret)) {
          throw new KeyVaultError("ERR_VAULT_INVALID_PRIVATE_KEY", "invalid private key");
        }
        const stored = storePrivateKey(secret as Hex);
        return { ...stored, backupQueued: queueNewSecret(stored) };
      });
    },

    deriveAccount(vaultId, index) {
      return settle(() => {
        enter({ method: "deriveAccount", vaultId, index });
        promptUserPresence();
        const phrase = seeds.get(normalizeAddress(vaultId));
        if (phrase === undefined)
          throw new KeyVaultError("ERR_VAULT_KEY_NOT_FOUND", "seed not found");
        const account = mnemonicToAccount(phrase, { addressIndex: index });
        const address = accountAddress(account);
        keys.set(address, { tier: "confirmed", account });
        return address;
      });
    },

    createSilentKey() {
      return settle(() => {
        enter({ method: "createSilentKey" });
        const account = privateKeyToAccount(generatePrivateKey());
        const address = accountAddress(account);
        keys.set(address, { tier: "silent", account });
        return address;
      });
    },

    async signTypedData(address, typedData) {
      const stored = keys.get(normalizeAddress(address));
      enter({
        method: "signTypedData",
        address: normalizeAddress(address),
        tier: stored?.tier,
        typedData,
      });
      const key = keyFor(address);
      // 与原生同契约：确认档 key 只走 `confirmAndSign`，单签入口没有绕过确认面的路径。
      if (key.tier === "confirmed") throw policyRejected("ConfirmationRequired");
      assertTier(typedData, key.tier);
      return signTyped(key, typedData);
    },

    // 与原生同序：档 → 步数 → 整批过策略（任一步拒 ⇒ 一签不出）→ 一次签完。fake 没有确认面，调用即视为用户已确认；
    // 取消 / 认证失败用 `failNext("confirmAndSign", …)` 模拟。
    async confirmAndSign(address, batch, requester) {
      const stored = keys.get(normalizeAddress(address));
      enter({
        method: "confirmAndSign",
        address: normalizeAddress(address),
        tier: stored?.tier,
        batch,
        ...(requester === undefined ? {} : { requester }),
      });
      const key = keyFor(address);
      if (key.tier !== "confirmed") throw policyRejected("TierMismatch");
      promptUserPresence();
      if (batch.length < 1 || batch.length > MAX_BATCH_STEPS) {
        throw new KeyVaultError("ERR_VAULT_INVALID_REQUEST", "invalid batch", "InvalidBatch");
      }
      for (const step of batch) {
        if (step.kind === "typedData" || step.kind === "botAgentApproval")
          assertTier(step.typedData, "confirmed");
      }
      const signatures: BatchStepSignature[] = [];
      for (const step of batch) signatures.push(await signStep(key, step));
      return signatures;
    },

    listAccounts(): Promise<readonly VaultKey[]> {
      return settle(() => {
        enter({ method: "listAccounts" });
        return [...keys].map(([address, key]) => ({ address, tier: key.tier }));
      });
    },

    hasSilentKey(address) {
      return settle(() => {
        const normalized = normalizeAddress(address);
        enter({ method: "hasSilentKey", address: normalized });
        return keys.get(normalized)?.tier === "silent";
      });
    },

    remove(address) {
      return settle(() => {
        enter({ method: "remove", address: normalizeAddress(address) });
        keys.delete(normalizeAddress(address));
      });
    },

    destroyWallet(vaultId, addresses) {
      return settle(() => {
        const normalized = addresses.map(normalizeAddress);
        enter({
          method: "destroyWallet",
          vaultId: normalizeAddress(vaultId),
          addresses: normalized,
        });
        promptUserPresence();
        for (const address of normalized) keys.delete(address);
        seeds.delete(normalizeAddress(vaultId));
      });
    },

    destroyAll() {
      return settle(() => {
        enter({ method: "destroyAll" });
        promptUserPresence();
        keys.clear();
        seeds.clear();
        pinnedKeysId = undefined;
        outbox.clear();
      });
    },

    securityLevel() {
      return settle(() => {
        enter({ method: "securityLevel" });
        return securityLevel;
      });
    },

    cloud,

    cloudBackupAvailability() {
      return settle(() => {
        enter({ method: "cloudBackupAvailability" });
        return cloud.availability();
      });
    },

    listCloudBackups({ interactive }) {
      return settle(() => {
        enter({ method: "listCloudBackups", interactive });
        requireCloud();
        if (cloud.takeListFailure()) {
          throw new KeyVaultError("ERR_VAULT_CLOUD_IO", "cannot list cloud backups", "List");
        }
        const availability = cloud.availability();
        if (!availability.available) throw new Error("unreachable");
        return {
          provider: availability.provider,
          keyFile: cloud.keyFile() !== undefined,
          entries: cloud.files().map((file) => file.entry),
        };
      });
    },

    enableCloudBackup(password, wallets) {
      return settle(() => {
        enter({ method: "enableCloudBackup", password, wallets });
        requireCloud();
        const passwordText = takeInput(password, "backupPassword");
        const existing = cloud.keyFile();
        let keysId: string;
        if (existing !== undefined) {
          if (existing.password.normalize("NFC") !== passwordText.normalize("NFC")) {
            throw new KeyVaultError("ERR_VAULT_DECRYPTION_FAILED", "backup could not be decrypted");
          }
          keysId = existing.keysId;
        } else {
          if (!fakePasswordAcceptable(passwordText)) {
            throw new KeyVaultError("ERR_VAULT_WEAK_PASSWORD", "backup password too weak");
          }
          keysSeq += 1;
          keysId = `fake-backup-keys-${keysSeq}`;
        }
        // 先全部封好再写：任一钱包读不出秘密 ⇒ 一个都不写（与原生「封完再上传、密钥文件最后写」同契约）
        if (wallets.length > 0) promptUserPresence();
        const files = wallets.flatMap((wallet) => sealWallet(wallet, keysId));
        writeAll(files);
        if (existing === undefined) cloud.setKeyFile({ keysId, password: passwordText });
        pinnedKeysId = keysId;
        // 全部刚上传过：队列里旧的（上一套密钥封的）作废
        outbox.clear();
        return { joined: existing !== undefined };
      });
    },

    backUpWalletToCloud(wallet) {
      return settle(() => {
        enter({ method: "backUpWalletToCloud", wallet });
        requireCloud();
        if (pinnedKeysId === undefined) {
          throw new KeyVaultError(
            "ERR_VAULT_KEY_NOT_FOUND",
            "cloud backup keys not found",
            "BackupKeys",
          );
        }
        promptUserPresence();
        writeAll(sealWallet(wallet, pinnedKeysId));
      });
    },

    queueCloudBackupEntries({ wallets }) {
      return settle(() => {
        enter({ method: "queueCloudBackupEntries", wallets });
        const keysId = pinnedKeysId;
        if (keysId === undefined) {
          throw new KeyVaultError(
            "ERR_VAULT_KEY_NOT_FOUND",
            "cloud backup keys not found",
            "BackupKeys",
          );
        }
        // 先全部校验封好再入队：只封金库里有的钱包的元数据，种类对不上整批拒（被攻破的 JS 不能给别的 vaultId 写元数据）
        const files = wallets.map((wallet) => {
          const vaultId = normalizeAddress(wallet.vaultId);
          const isSeed = seeds.has(vaultId);
          if (!isSeed && !importedKeys.has(vaultId)) {
            throw new KeyVaultError("ERR_VAULT_KEY_NOT_FOUND", "vault seed not found");
          }
          if (isSeed !== (wallet.kind === "seed")) {
            throw new KeyVaultError(
              "ERR_VAULT_INVALID_REQUEST",
              "wallet kind mismatch",
              "WalletKind",
            );
          }
          return sealedFile(
            { kind: "walletMetadata", record: { ...wallet, vaultId } },
            keysId,
            vaultId,
          );
        });
        for (const file of files) enqueue(file);
      });
    },

    flushCloudBackupQueue(): Promise<CloudBackupFlushed> {
      return settle(() => {
        enter({ method: "flushCloudBackupQueue" });
        const uploaded: CloudBackupQueueEntry[] = [];
        // 与原生同：按序上传，第一个失败即停；云端失败不 reject，没传成的留在队列
        for (const [slot, { entry, file }] of [...outbox]) {
          if (!cloud.availability().available) break;
          if (entry.removal ? cloud.takeDeleteFailure() : cloud.takeWriteFailure()) break;
          if (file === undefined) cloud.store.delete(slot);
          else cloud.store.set(slot, file);
          outbox.delete(slot);
          uploaded.push(entry);
        }
        return { uploaded, pending: [...outbox.values()].map(({ entry }) => entry) };
      });
    },

    deleteCloudBackup(vaultId, { interactive }) {
      return settle(() => {
        const normalized = normalizeAddress(vaultId);
        enter({ method: "deleteCloudBackup", vaultId: normalized, interactive });
        // 先撤队列：云端没删成也不会被之后的上传带回来
        dropQueued(normalized);
        requireCloud();
        if (cloud.takeDeleteFailure()) {
          throw new KeyVaultError("ERR_VAULT_CLOUD_IO", "cannot delete cloud backup", "Delete");
        }
        cloud.delete(normalized);
      });
    },

    disableCloudBackup() {
      return settle(() => {
        enter({ method: "disableCloudBackup" });
        requireCloud();
        // 与原生同序：条目在先、密钥文件最后，本机备份密钥等云端删干净才删
        const slots = [...cloud.store.keys()];
        for (const [i, slot] of slots.entries()) {
          if (i === 1 && cloud.takeDeleteFailure()) {
            throw new KeyVaultError("ERR_VAULT_CLOUD_IO", "cannot delete cloud backup", "Delete");
          }
          cloud.store.delete(slot);
        }
        if (cloud.takeDeleteFailure()) {
          throw new KeyVaultError("ERR_VAULT_CLOUD_IO", "cannot delete cloud backup", "Delete");
        }
        cloud.deleteKeyFile();
        pinnedKeysId = undefined;
        outbox.clear();
      });
    },

    verifyBackupPassword(password) {
      return settle(() => {
        enter({ method: "verifyBackupPassword", password });
        unlockPinnedKeyFile(takeInput(password, "backupPassword"));
      });
    },

    changeBackupPassword(current, next) {
      return settle(() => {
        enter({ method: "changeBackupPassword", current, next });
        const nextText = takeInput(next, "backupPassword");
        // 与原生同：先判新密码策略，注定被拒的修改不必先跑一遍 KDF
        if (!fakePasswordAcceptable(nextText)) {
          throw new KeyVaultError("ERR_VAULT_WEAK_PASSWORD", "backup password too weak");
        }
        const keyFile = unlockPinnedKeyFile(takeInput(current, "backupPassword"));
        if (cloud.takeWriteFailure()) {
          throw new KeyVaultError("ERR_VAULT_CLOUD_IO", "cannot write cloud backup", "Write");
        }
        cloud.setKeyFile({ keysId: keyFile.keysId, password: nextText });
      });
    },

    resetBackupPassword(password, wallets): Promise<CloudBackupReset> {
      return settle(() => {
        enter({ method: "resetBackupPassword", password, wallets });
        requireCloud();
        const passwordText = takeInput(password, "backupPassword");
        if (!fakePasswordAcceptable(passwordText)) {
          throw new KeyVaultError("ERR_VAULT_WEAK_PASSWORD", "backup password too weak");
        }
        keysSeq += 1;
        const keysId = `fake-backup-keys-${keysSeq}`;
        if (wallets.length > 0) promptUserPresence();
        const files = wallets.flatMap((wallet) => sealWallet(wallet, keysId));
        // 先覆盖：逐条写、新密钥文件最后写（提交点）；写失败 ⇒ 旧密钥文件与本机旧密钥都还在。已覆盖了条目再失败
        // ⇒ `PartialReset`（与原生同：那些条目已封给新密钥、旧密码也打不开了）
        for (const [index, file] of [...files, undefined].entries()) {
          if (cloud.takeWriteFailure()) {
            throw new KeyVaultError(
              "ERR_VAULT_CLOUD_IO",
              "cannot write cloud backup",
              index > 0 ? "PartialReset" : "Write",
            );
          }
          if (file === undefined) cloud.setKeyFile({ keysId, password: passwordText });
          else cloud.store.set(slotOf(file.entry), file);
        }
        pinnedKeysId = keysId;
        outbox.clear();
        // 后删：其余条目封给旧密钥、新密码解不开，尽力删
        let removedEntries = 0;
        let leftoverEntries = 0;
        for (const [slot, file] of [...cloud.store]) {
          if (file.sealedFor === keysId) continue;
          if (cloud.takeDeleteFailure()) {
            leftoverEntries += 1;
            continue;
          }
          cloud.store.delete(slot);
          removedEntries += 1;
        }
        return { removedEntries, leftoverEntries };
      });
    },

    discardSecretInput(handle) {
      return settle(() => {
        enter({ method: "discardSecretInput", handle });
        inputs.delete(handle);
      });
    },

    restoreCloudBackups(password): Promise<CloudBackupRestored> {
      return settle(() => {
        enter({ method: "restoreCloudBackups", password });
        assertDeviceSecure();
        requireCloud();
        const passwordText = takeInput(password, "backupPassword");
        const keyFile = cloud.keyFile();
        if (keyFile === undefined) {
          throw new KeyVaultError("ERR_VAULT_BACKUP_NOT_FOUND", "cloud backup not found");
        }
        if (keyFile.password.normalize("NFC") !== passwordText.normalize("NFC")) {
          throw new KeyVaultError("ERR_VAULT_DECRYPTION_FAILED", "backup could not be decrypted");
        }
        let rejectedEntries = 0;
        const opened = cloud.files().filter((file) => {
          const genuine = file.sealedFor === keyFile.keysId && file.signedBy === keyFile.keysId;
          if (!genuine) rejectedEntries += 1;
          return genuine;
        });
        const metadata = new Map<Address, BackupWalletRecord>();
        for (const file of opened) {
          if (file.payload.kind === "walletMetadata") {
            metadata.set(normalizeAddress(file.payload.record.vaultId), file.payload.record);
          }
        }
        const wallets: RestoredBackupWallet[] = [];
        for (const file of [...opened].sort((a, b) => a.entry.sealedAt - b.entry.sealedAt)) {
          const { payload } = file;
          if (payload.kind !== "seed" && payload.kind !== "importedKey") continue;
          const record = metadata.get(normalizeAddress(file.entry.vaultId));
          wallets.push(
            payload.kind === "seed"
              ? restoreSeed(payload.phrase, record?.kind === "seed" ? record : undefined)
              : restoreImportedKey(
                  payload.privateKey,
                  record?.kind === "importedKey" ? record : undefined,
                ),
          );
        }
        pinnedKeysId = keyFile.keysId;
        return { wallets, rejectedEntries };
      });
    },
  };

  /**
   * 用密码解开云端密钥文件、核对它就是本机钉住的那套（原生同：错误密码 / 篡改 / 换成别的一套同一个错）。本机没有备份密钥 ⇒
   * `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）；云端没有密钥文件 ⇒ `ERR_VAULT_BACKUP_NOT_FOUND`。
   */
  function unlockPinnedKeyFile(passwordText: string): FakeKeyFile {
    if (pinnedKeysId === undefined) {
      throw new KeyVaultError(
        "ERR_VAULT_KEY_NOT_FOUND",
        "cloud backup keys not found",
        "BackupKeys",
      );
    }
    requireCloud();
    const keyFile = cloud.keyFile();
    if (keyFile === undefined) {
      throw new KeyVaultError("ERR_VAULT_BACKUP_NOT_FOUND", "cloud backup not found");
    }
    if (
      keyFile.keysId !== pinnedKeysId ||
      keyFile.password.normalize("NFC") !== passwordText.normalize("NFC")
    ) {
      throw new KeyVaultError("ERR_VAULT_DECRYPTION_FAILED", "backup could not be decrypted");
    }
    return keyFile;
  }

  /** 一个钱包的秘密 + 元数据两个条目。秘密按 `vaultId` 从金库取（与原生同：JS 只给元数据），种类对不上即拒。 */
  function sealWallet(wallet: BackupWalletRecord, keysId: string): FakeCloudFile[] {
    const vaultId = normalizeAddress(wallet.vaultId);
    const phrase = seeds.get(vaultId);
    const privateKey = importedKeys.get(vaultId);
    if (phrase === undefined && privateKey === undefined) {
      throw new KeyVaultError("ERR_VAULT_KEY_NOT_FOUND", "vault seed not found");
    }
    if ((phrase !== undefined) !== (wallet.kind === "seed")) {
      throw new KeyVaultError("ERR_VAULT_INVALID_REQUEST", "wallet kind mismatch", "WalletKind");
    }
    return [
      sealedFile(
        phrase === undefined
          ? { kind: "importedKey", privateKey: privateKey as Hex }
          : { kind: "seed", phrase },
        keysId,
        vaultId,
      ),
      sealedFile({ kind: "walletMetadata", record: { ...wallet, vaultId } }, keysId, vaultId),
    ];
  }

  function sealedFile(
    payload: FakeCloudFile["payload"],
    keysId: string,
    vaultId: Address,
  ): FakeCloudFile {
    return {
      entry: { vaultId, kind: payload.kind, sealedAt: Date.now() },
      sealedFor: keysId,
      signedBy: keysId,
      payload,
    };
  }

  function writeAll(files: readonly FakeCloudFile[]): void {
    if (cloud.takeWriteFailure()) {
      throw new KeyVaultError("ERR_VAULT_CLOUD_IO", "cannot write cloud backup", "Write");
    }
    for (const file of files) cloud.store.set(slotOf(file.entry), file);
  }

  /** seed 恢复：按元数据的派生索引（并上 index 0）逐个派生落盘，账户名 / 隐藏原样交回。 */
  function restoreSeed(
    phrase: string,
    record: BackupWalletRecord | undefined,
  ): RestoredBackupWallet {
    const imported = storeMnemonic(phrase);
    const saved = new Map((record?.accounts ?? []).map((account) => [account.index, account]));
    const indices = [...new Set([0, ...saved.keys()])].sort((a, b) => a - b);
    return {
      vaultId: imported.vaultId,
      kind: "seed",
      alreadyExisted: imported.alreadyExisted,
      walletName: record?.walletName,
      accounts: indices.map((index) => {
        const account = mnemonicToAccount(phrase, { addressIndex: index });
        keys.set(accountAddress(account), { tier: "confirmed", account });
        return {
          index,
          address: accountAddress(account),
          name: saved.get(index)?.name,
          hidden: saved.get(index)?.hidden ?? false,
        };
      }),
    };
  }

  function restoreImportedKey(
    privateKey: Hex,
    record: BackupWalletRecord | undefined,
  ): RestoredBackupWallet {
    const imported = storePrivateKey(privateKey);
    return {
      vaultId: imported.vaultId,
      kind: "importedKey",
      alreadyExisted: imported.alreadyExisted,
      walletName: undefined,
      accounts: [
        { index: 0, address: imported.address, name: record?.accounts[0]?.name, hidden: false },
      ],
    };
  }
}
