// 本地钱包元数据仓储（`LocalWalletRepository` 的 mobile 适配器，ADR-0177）—— 落 `expo-sqlite/kv-store`（ADR-0125）。
//
// 🔒 只存非秘密元数据：种类、钱包名、vaultId、派生账户 {index, address}、备份状态与时间戳，外加「Recovery phrase N」的单调编号计数器
// 与云备份开关状态（开没开、上次验证密码的时间、待补删云文件的 vaultId、静默同步的指纹与这一段失败从何时开始）。
// 封好的待上传字节在原生队列里，不在这里。助记词 / 私钥 / 备份密钥只在密钥金库里。
// 异步读（不进同步读白名单）：收款硬门在元数据读回前判 `pending`，不先放出地址。
// 解码逐条校验：单条脏数据只丢那一条；整体不合契约当作空列表（金库里的 key 不受影响，元数据丢失 = 收款门 fail closed）。
import { isValidAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";
import type {
  BackupState,
  CloudBackupSettings,
  CloudBackupSyncState,
  DerivedAccount,
  LocalWallet,
  LocalWalletRepository,
  StoredSeedWallet,
} from "@sigla/wallet";
import {
  CLOUD_BACKUP_SYNC_IDLE,
  migrateWalletNames,
  WALLET_NAME_MAX_LENGTH,
} from "@sigla/wallet/shell";

import { kvStore } from "../storage/kvStore";

export const LOCAL_WALLETS_KEY = "sigla:local-wallets";

/**
 * v2（ADR-0181，SIGLA-1524）：加钱包名与 `nextWalletNumber` 计数器。v1 存量读回时补名并升到 v2（只迁一次）。
 */
const SCHEMA_VERSION = 2;
const LEGACY_SCHEMA_VERSION = 1;
const BACKUP_STATES: readonly BackupState[] = [
  "unbacked",
  "manualVerified",
  "cloudBacked",
  "fullyBacked",
];

/** 本适配器需要的 KV 底座能力面（= `expo-sqlite/kv-store` 的异步子集），测试注入内存实现。 */
export interface LocalWalletBackend {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
}

// 方法挂在 `SQLiteStorage` 原型上，解构取用会丢 `this`，故逐个转调（同 savedAccountStorage 的治法）。
const kvStoreBackend: LocalWalletBackend = {
  getItem: (key) => kvStore.getItem(key),
  setItem: (key, value) => kvStore.setItem(key, value),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function decodeAccount(raw: unknown): DerivedAccount | undefined {
  if (!isRecord(raw) || !isValidAddress(raw.address)) return undefined;
  const { index } = raw;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return undefined;
  return { index, address: normalizeAddress(raw.address) };
}

/** 存量里可能没有 / 坏掉的钱包名：缺名 ⇒ 交给迁移补；超长 / 非字符串 ⇒ 当缺名。 */
function decodeWalletName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const name = raw.trim();
  // 超长按 code point 截断而不是丢弃——别把用户起的名字静默换成默认名
  return name === "" ? undefined : Array.from(name).slice(0, WALLET_NAME_MAX_LENGTH).join("");
}

function decodeWallet(raw: unknown): LocalWallet | StoredSeedWallet | undefined {
  if (!isRecord(raw) || !isValidAddress(raw.vaultId)) return undefined;
  const backup = raw.backup;
  if (!(BACKUP_STATES as readonly unknown[]).includes(backup)) return undefined;
  if (!isTimestamp(raw.createdAt)) return undefined;
  if (raw.backupUpdatedAt !== undefined && !isTimestamp(raw.backupUpdatedAt)) return undefined;
  const base = {
    vaultId: normalizeAddress(raw.vaultId),
    backup: backup as BackupState,
    backupUpdatedAt: raw.backupUpdatedAt,
    createdAt: raw.createdAt,
  };
  if (raw.kind === "importedKey") return { kind: "importedKey", ...base };
  if (raw.kind !== "seed" || !Array.isArray(raw.accounts)) return undefined;
  const accounts = raw.accounts.flatMap((entry: unknown) => {
    const account = decodeAccount(entry);
    return account === undefined ? [] : [account];
  });
  return { kind: "seed", ...base, name: decodeWalletName(raw.name), accounts };
}

interface DecodedStore {
  readonly wallets: readonly LocalWallet[];
  readonly nextWalletNumber: number;
  /** App 级云备份开关（ADR-0183）；缺省 = 关、未验证过。 */
  readonly cloudBackup: CloudBackupSettings;
  /** 删了本机钱包、云端文件还没删成的 vaultId（ADR-0183 决策 8）；缺省 = 空。 */
  readonly pendingCloudDeletions: readonly Address[];
  /** 静默同步状态（ADR-0183 决策 3 / 4）；缺省 = 空指纹、零失败。 */
  readonly cloudBackupSync: CloudBackupSyncState;
  /** 读回时补过名 / 是 v1 落盘 ⇒ 需要把迁移结果写回（只迁一次）。 */
  readonly migrated: boolean;
}

const CLOUD_BACKUP_OFF: CloudBackupSettings = { enabled: false, passwordVerifiedAt: undefined };

const EMPTY_STORE: DecodedStore = {
  wallets: [],
  nextWalletNumber: 1,
  cloudBackup: CLOUD_BACKUP_OFF,
  pendingCloudDeletions: [],
  cloudBackupSync: CLOUD_BACKUP_SYNC_IDLE,
  migrated: false,
};

/** 坏掉的指纹当作空：下次同步把全部元数据重封一遍（多传一次，不漏传）。 */
function decodeCloudBackupSync(raw: unknown): CloudBackupSyncState {
  if (!isRecord(raw)) return CLOUD_BACKUP_SYNC_IDLE;
  const failingSince = isTimestamp(raw.failingSince) ? raw.failingSince : undefined;
  const entries = isRecord(raw.mirror) ? Object.entries(raw.mirror) : [];
  const mirror = entries.every(([, value]) => typeof value === "string")
    ? (Object.fromEntries(entries) as Record<string, string>)
    : {};
  return { mirror, failingSince };
}

function decodePendingCloudDeletions(raw: unknown): readonly Address[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isValidAddress).map(normalizeAddress))];
}

function decodeCloudBackup(raw: unknown): CloudBackupSettings {
  if (!isRecord(raw) || raw.enabled !== true) return CLOUD_BACKUP_OFF;
  return {
    enabled: true,
    passwordVerifiedAt: isTimestamp(raw.passwordVerifiedAt) ? raw.passwordVerifiedAt : undefined,
  };
}

function decodeStore(raw: string): DecodedStore {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return EMPTY_STORE;
  }
  if (
    !isRecord(decoded) ||
    (decoded.v !== SCHEMA_VERSION && decoded.v !== LEGACY_SCHEMA_VERSION) ||
    !Array.isArray(decoded.wallets)
  ) {
    return EMPTY_STORE;
  }
  const seen = new Set<Address>();
  const stored = decoded.wallets.flatMap((entry: unknown) => {
    const wallet = decodeWallet(entry);
    if (wallet === undefined || seen.has(wallet.vaultId)) return [];
    seen.add(wallet.vaultId);
    return [wallet];
  });
  const migration = migrateWalletNames(stored);
  const counter = decoded.nextWalletNumber;
  const persisted =
    typeof counter === "number" && Number.isSafeInteger(counter) && counter >= 1 ? counter : 1;
  return {
    wallets: migration.wallets,
    // 计数器只增不减：取落盘值与「已占用默认名之后」的较大者（落盘计数器丢失 / 被改小也不会回收编号）
    nextWalletNumber: Math.max(persisted, migration.nextWalletNumber),
    cloudBackup: decodeCloudBackup(decoded.cloudBackup),
    pendingCloudDeletions: decodePendingCloudDeletions(decoded.pendingCloudDeletions),
    cloudBackupSync:
      "cloudBackupSync" in decoded
        ? decodeCloudBackupSync(decoded.cloudBackupSync)
        : CLOUD_BACKUP_SYNC_IDLE,
    migrated:
      decoded.v === LEGACY_SCHEMA_VERSION ||
      stored.some((w) => w.kind === "seed" && w.name === undefined),
  };
}

export function decodeLocalWallets(raw: string): LocalWallet[] {
  return [...decodeStore(raw).wallets];
}

export function encodeLocalWallets(
  wallets: readonly LocalWallet[],
  nextWalletNumber = migrateWalletNames(wallets).nextWalletNumber,
  cloudBackup: CloudBackupSettings = CLOUD_BACKUP_OFF,
  pendingCloudDeletions: readonly Address[] = [],
  cloudBackupSync: CloudBackupSyncState = CLOUD_BACKUP_SYNC_IDLE,
): string {
  const syncIdle =
    cloudBackupSync.failingSince === undefined && Object.keys(cloudBackupSync.mirror).length === 0;
  return JSON.stringify({
    v: SCHEMA_VERSION,
    nextWalletNumber,
    wallets,
    ...(cloudBackup.enabled ? { cloudBackup } : {}),
    ...(pendingCloudDeletions.length > 0 ? { pendingCloudDeletions } : {}),
    ...(syncIdle ? {} : { cloudBackupSync }),
  });
}

/**
 * 所有访问串行（读-改-写），避免两次 save 交错丢更新、也让首次读回的存量迁移只发生一次。
 * `onChange` 在每次写盘成功后调用（壳的元数据快照据此刷新）。
 */
export function createLocalWalletStorage(
  backend: LocalWalletBackend = kvStoreBackend,
  onChange: () => void = () => undefined,
): LocalWalletRepository {
  let queue: Promise<unknown> = Promise.resolve();

  function serial<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  }

  async function read(): Promise<DecodedStore> {
    const raw = await backend.getItem(LOCAL_WALLETS_KEY);
    if (raw === null) return EMPTY_STORE;
    const store = decodeStore(raw);
    if (store.migrated) {
      // 写回失败不拖垮读：迁移结果是确定的（按 createdAt 定序），内存里的已经对，下次读再试一次写回
      try {
        await backend.setItem(
          LOCAL_WALLETS_KEY,
          encodeLocalWallets(
            store.wallets,
            store.nextWalletNumber,
            store.cloudBackup,
            store.pendingCloudDeletions,
            store.cloudBackupSync,
          ),
        );
        onChange();
      } catch {
        // 见上
      }
    }
    return store;
  }

  function write(
    update: (store: DecodedStore) => {
      wallets: readonly LocalWallet[];
      nextWalletNumber: number;
      cloudBackup?: CloudBackupSettings;
      pendingCloudDeletions?: readonly Address[];
      cloudBackupSync?: CloudBackupSyncState;
    },
  ): Promise<void> {
    return serial(async () => {
      const current = await read();
      const next = update(current);
      await backend.setItem(
        LOCAL_WALLETS_KEY,
        encodeLocalWallets(
          next.wallets,
          next.nextWalletNumber,
          next.cloudBackup ?? current.cloudBackup,
          next.pendingCloudDeletions ?? current.pendingCloudDeletions,
          next.cloudBackupSync ?? current.cloudBackupSync,
        ),
      );
      onChange();
    });
  }

  return {
    list: () => serial(async () => [...(await read()).wallets]),
    save: (wallet) =>
      write(({ wallets, nextWalletNumber }) => {
        const index = wallets.findIndex((candidate) => candidate.vaultId === wallet.vaultId);
        return {
          nextWalletNumber,
          wallets:
            index === -1
              ? [...wallets, wallet]
              : wallets.map((candidate, i) => (i === index ? wallet : candidate)),
        };
      }),
    remove: (vaultId) => {
      const normalized = normalizeAddress(vaultId);
      return write(({ wallets, nextWalletNumber }) => ({
        nextWalletNumber,
        wallets: wallets.filter((wallet) => wallet.vaultId !== normalized),
      }));
    },
    async takeWalletNumber() {
      let taken = 1;
      await write(({ wallets, nextWalletNumber }) => {
        taken = nextWalletNumber;
        return { wallets, nextWalletNumber: nextWalletNumber + 1 };
      });
      return taken;
    },
    raiseWalletNumber: (next) =>
      write(({ wallets, nextWalletNumber }) => ({
        wallets,
        nextWalletNumber: Math.max(nextWalletNumber, next),
      })),
    cloudBackupSettings: () => serial(async () => (await read()).cloudBackup),
    saveCloudBackupSettings: (cloudBackup) =>
      write(({ wallets, nextWalletNumber }) => ({ wallets, nextWalletNumber, cloudBackup })),
    pendingCloudDeletions: () => serial(async () => (await read()).pendingCloudDeletions),
    savePendingCloudDeletions: (vaultIds) =>
      write(({ wallets, nextWalletNumber }) => ({
        wallets,
        nextWalletNumber,
        pendingCloudDeletions: vaultIds.map(normalizeAddress),
      })),
    cloudBackupSync: () => serial(async () => (await read()).cloudBackupSync),
    saveCloudBackupSync: (cloudBackupSync) =>
      write(({ wallets, nextWalletNumber }) => ({ wallets, nextWalletNumber, cloudBackupSync })),
  };
}
