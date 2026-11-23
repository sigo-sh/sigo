// 本地钱包聚合（ADR-0177 决策 6）：种类、`vaultId`、派生账户集、备份状态机。纯函数、零 IO、不含任何秘密——
// 助记词与私钥只在密钥金库里；这里只记「金库里有哪粒 seed / 哪把导入私钥、派生到了哪些索引、备份到了哪一步」。
import { normalizeAddress, type Address } from "@sigla/shared-kernel/server";

/** 本地钱包的密钥来源：一粒助记词（可派生多账户）或一把导入私钥（单地址、不可派生）。 */
export type LocalWalletKind = "seed" | "importedKey";

/** 备份状态：`unbacked → manualVerified | cloudBacked → fullyBacked`。 */
export type BackupState = "unbacked" | "manualVerified" | "cloudBacked" | "fullyBacked";

/**
 * 驱动备份状态机的事件。`manualVerified` = 手抄后抽查校验通过（校验本身在原生 view 里做，JS 只收结果）；
 * `cloudBackedUp` = 加密云备份已上传；`cloudBackupLost` = 核对云端清单发现备份文件没了（回退）。
 */
export type BackupEvent = "manualVerified" | "cloudBackedUp" | "cloudBackupLost";

/**
 * 删除钱包前置备份检查的时效：删除是销毁本机唯一副本，元数据里的「已备份」可能早已失真（纸条丢了、云端文件被删），
 * 所以要求本次删除前 `DELETE_BACKUP_CHECK_WINDOW_MS` 内刚过一次手抄抽查——导入时「手里有助记词」不算，那是过去时。
 */
export const DELETE_BACKUP_CHECK_WINDOW_MS = 10 * 60_000;

/** 删除钱包的前置检查是否已过：`checkedAt` = 最近一次抽查通过的时刻（本进程内；没有 = `undefined`）。 */
export function deletionCleared(checkedAt: number | undefined, now: number): boolean {
  return checkedAt !== undefined && now - checkedAt <= DELETE_BACKUP_CHECK_WINDOW_MS;
}

/** 每个本地钱包最多派生的账户数（ADR-0181 决策 7：已保存账户总数放到 50，每粒助记词仍是 10）。 */
export const LOCAL_WALLET_ACCOUNT_LIMIT = 10;

/** 钱包名最大字符数（按 code point 计）。与已保存账户昵称、云备份元数据里的昵称同为 24；原生 `backup_entry.rs` 同值。 */
export const WALLET_NAME_MAX_LENGTH = 24;

/**
 * 默认钱包名「Recovery phrase N」（ADR-0182：用户可见的组叫助记词）：N 取自单调计数器，删除钱包不回收（列表里不会出现两个同名默认钱包）。
 * 落盘的是这个英文规范串；壳据 `defaultWalletNumberOf` 认出默认名后按 locale 渲染。
 */
export function defaultWalletName(number: number): string {
  return `Recovery phrase ${number}`;
}

export type WalletNameRejection = "invalidName";

export type WalletNameResult =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly reason: WalletNameRejection };

/**
 * 校验用户给的钱包名：首尾空白去掉，空 / 超 `WALLET_NAME_MAX_LENGTH`（code point）⇒ 拒。
 * 命名入口（改名、导入时可选填）共用；「空 = 用默认名」由调用方在校验之前判。
 */
export function parseWalletName(raw: string): WalletNameResult {
  const name = raw.trim();
  if (name === "" || Array.from(name).length > WALLET_NAME_MAX_LENGTH) {
    return { ok: false, reason: "invalidName" };
  }
  return { ok: true, name };
}

const MAX_DEFAULT_WALLET_NUMBER = 1_000_000;
const DEFAULT_WALLET_NAME = /^Recovery phrase (\d+)$/;

/** 名字若是默认名「Recovery phrase N」返回 N，否则 `undefined`——恢复他机备份时据此把本机计数器抬过去避免撞名；壳据此本地化默认名。 */
export function defaultWalletNumberOf(name: string): number | undefined {
  const match = DEFAULT_WALLET_NAME.exec(name);
  if (!match?.[1]) return undefined;
  const number = Number(match[1]);
  // 上限防怪名（他机备份 / 手改）把计数器撑到离谱的数
  return Number.isSafeInteger(number) && number > 0 && number <= MAX_DEFAULT_WALLET_NUMBER
    ? number
    : undefined;
}

/** seed 钱包按索引派生出的一个账户（地址是公开信息，私钥单独落在金库里）。 */
export interface DerivedAccount {
  readonly index: number;
  readonly address: Address;
}

interface LocalWalletBase {
  /** 本地钱包键 = index-0 地址（导入私钥即该地址），小写归一，不另造 id。 */
  readonly vaultId: Address;
  readonly backup: BackupState;
  /** 备份状态最近一次变化的时间（ms）；从没备份过 = `undefined`。 */
  readonly backupUpdatedAt: number | undefined;
  readonly createdAt: number;
}

export interface SeedWallet extends LocalWalletBase {
  readonly kind: "seed";
  /** 钱包名（用户可见的助记词名，默认「Recovery phrase N」，可改名）。导入私钥无钱包名。 */
  readonly name: string;
  /** 当前挂在本机的派生账户，按 index 升序。可以为空——移除最后一个账户不销毁 seed。 */
  readonly accounts: readonly DerivedAccount[];
}

export interface ImportedKeyWallet extends LocalWalletBase {
  readonly kind: "importedKey";
}

export type LocalWallet = SeedWallet | ImportedKeyWallet;

export type DeriveRejection =
  /** 已到 `LOCAL_WALLET_ACCOUNT_LIMIT`。 */
  | "accountLimitReached"
  | "indexTaken"
  /** 派生出的地址已挂在本钱包（不应发生：同一 seed 不同索引地址不同）。 */
  | "accountExists";

export type DeriveResult =
  | { readonly ok: true; readonly wallet: SeedWallet }
  | { readonly ok: false; readonly reason: DeriveRejection };

const BACKUP_TRANSITIONS: Readonly<
  Record<BackupState, Readonly<Record<BackupEvent, BackupState>>>
> = {
  unbacked: {
    manualVerified: "manualVerified",
    cloudBackedUp: "cloudBacked",
    cloudBackupLost: "unbacked",
  },
  manualVerified: {
    manualVerified: "manualVerified",
    cloudBackedUp: "fullyBacked",
    cloudBackupLost: "manualVerified",
  },
  cloudBacked: {
    manualVerified: "fullyBacked",
    cloudBackedUp: "cloudBacked",
    cloudBackupLost: "unbacked",
  },
  fullyBacked: {
    manualVerified: "fullyBacked",
    cloudBackedUp: "fullyBacked",
    cloudBackupLost: "manualVerified",
  },
};

/** 备份状态机的唯一转移函数；同一事件重放幂等。 */
export function applyBackupEvent(state: BackupState, event: BackupEvent): BackupState {
  return BACKUP_TRANSITIONS[state][event];
}

/** 资金入口硬门的判据：至少有一条备份腿。 */
export function isBackedUp(wallet: Pick<LocalWallet, "backup">): boolean {
  return wallet.backup !== "unbacked";
}

export function newSeedWallet(input: {
  readonly vaultId: Address;
  readonly name: string;
  readonly backup: BackupState;
  readonly now: number;
}): SeedWallet {
  const vaultId = normalizeAddress(input.vaultId);
  return {
    kind: "seed",
    name: input.name,
    vaultId,
    accounts: [{ index: 0, address: vaultId }],
    backup: input.backup,
    backupUpdatedAt: input.backup === "unbacked" ? undefined : input.now,
    createdAt: input.now,
  };
}

export function newImportedKeyWallet(input: {
  readonly vaultId: Address;
  readonly backup: BackupState;
  readonly now: number;
}): ImportedKeyWallet {
  return {
    kind: "importedKey",
    vaultId: normalizeAddress(input.vaultId),
    backup: input.backup,
    backupUpdatedAt: input.backup === "unbacked" ? undefined : input.now,
    createdAt: input.now,
  };
}

/** 记一次备份事件；状态不变则原样返回（不刷时间戳）。 */
export function recordBackupEvent<W extends LocalWallet>(
  wallet: W,
  event: BackupEvent,
  now: number,
): W {
  const backup = applyBackupEvent(wallet.backup, event);
  if (backup === wallet.backup) return wallet;
  return { ...wallet, backup, backupUpdatedAt: now };
}

/** 本钱包当前挂着的全部账户地址。 */
export function walletAddresses(wallet: LocalWallet): readonly Address[] {
  return wallet.kind === "seed"
    ? wallet.accounts.map((account) => account.address)
    : [wallet.vaultId];
}

/**
 * 下一个派生索引：当前最大索引 + 1（没有账户 = 0）。不回填空位（ADR-0182 决策 4）——回填会让「新建账户」
 * 悄悄复活一个用户藏起来 / 移走过的旧地址；新建永远得到一个从未出现过的地址。
 */
export function nextDerivationIndex(wallet: SeedWallet): number {
  return wallet.accounts.reduce((max, account) => Math.max(max, account.index + 1), 0);
}

/** 派生是否可行（调金库之前先问，避免为一个注定被拒的派生弹认证）：放行 = `undefined`。 */
export function deriveRejection(wallet: SeedWallet): DeriveRejection | undefined {
  return wallet.accounts.length >= LOCAL_WALLET_ACCOUNT_LIMIT ? "accountLimitReached" : undefined;
}

export function addDerivedAccount(
  wallet: SeedWallet,
  index: number,
  address: Address,
): DeriveResult {
  const rejection = deriveRejection(wallet);
  if (rejection) return { ok: false, reason: rejection };
  if (wallet.accounts.some((account) => account.index === index)) {
    return { ok: false, reason: "indexTaken" };
  }
  const normalized = normalizeAddress(address);
  if (wallet.accounts.some((account) => account.address === normalized)) {
    return { ok: false, reason: "accountExists" };
  }
  const accounts = [...wallet.accounts, { index, address: normalized }].sort(
    (a, b) => a.index - b.index,
  );
  return { ok: true, wallet: { ...wallet, accounts } };
}

/** 按账户地址（大小写无关）找所属本地钱包。 */
export function walletContaining(
  wallets: readonly LocalWallet[],
  address: Address,
): LocalWallet | undefined {
  const normalized = normalizeAddress(address);
  return wallets.find((wallet) => walletAddresses(wallet).includes(normalized));
}

/**
 * 导入落到本机已有钱包上时的收敛（`source` = 这次导入的是助记词还是私钥，导入地址即 `wallet.vaultId` 或其账户之一）：
 * - 导入助记词 = 用户手里有这份助记词 ⇒ 记一次 `manualVerified`；
 * - 导入私钥钱包上再导入它的助记词 ⇒ 升级成 seed 钱包（金库里已存下 seed，元数据不记就成了孤儿），备份状态保留；
 * - seed 钱包的 index-0 账户移除过、再次导入 ⇒ 金库已重新落下 index-0 key，把账户挂回来。
 * 其余情形原样返回。
 */
export function absorbImport(
  wallet: LocalWallet,
  source: LocalWalletKind,
  now: number,
  /** 导入私钥钱包被助记词升级成 seed 钱包时用的名字（调用方从计数器取）。 */
  upgradedName: string,
): LocalWallet {
  let next: LocalWallet = wallet;
  if (next.kind === "importedKey" && source === "seed") {
    next = {
      ...next,
      kind: "seed",
      name: upgradedName,
      accounts: [{ index: 0, address: next.vaultId }],
    };
  }
  if (next.kind === "seed" && !next.accounts.some((account) => account.index === 0)) {
    const added = addDerivedAccount(next, 0, next.vaultId);
    if (added.ok) next = added.wallet;
  }
  return source === "seed" ? recordBackupEvent(next, "manualVerified", now) : next;
}

/** 是否有云备份这条腿（`cloudBacked` / `fullyBacked`）。 */
export function hasCloudBackup(wallet: LocalWallet): boolean {
  return wallet.backup === "cloudBacked" || wallet.backup === "fullyBacked";
}

/**
 * 失去云这条腿后的备份状态（关闭云备份开关前的二次确认据此列出「会变为未备份 / 只剩手抄」的条目，与命令实际回退同一份规则）。
 * 没有云备份腿 ⇒ 原样。
 */
export function backupStateWithoutCloud(wallet: Pick<LocalWallet, "backup">): BackupState {
  return applyBackupEvent(wallet.backup, "cloudBackupLost");
}

/** 是否有手抄这条腿（`manualVerified` / `fullyBacked`）。 */
export function hasManualBackup(wallet: LocalWallet): boolean {
  return wallet.backup === "manualVerified" || wallet.backup === "fullyBacked";
}

/**
 * 云备份恢复落到本机：`existing` = 本机已有同 vaultId 的钱包（没有 = 新建）。恢复出的派生账户逐个挂上（已挂着的不动）；
 * 导入私钥钱包上恢复出它的 seed ⇒ 升级为 seed 钱包。云端那份备份就是一条备份腿 ⇒ 记 `cloudBackedUp`。
 */
export function adoptRestoredBackup(
  existing: LocalWallet | undefined,
  restored: {
    readonly vaultId: Address;
    readonly kind: LocalWalletKind;
    readonly accounts: readonly DerivedAccount[];
    /** 新建 / 升级成 seed 钱包时用的名字（备份里带的名字，或缺名时的默认名）；本机已是 seed 钱包则沿用其原名。 */
    readonly name: string;
  },
  now: number,
): LocalWallet {
  const vaultId = normalizeAddress(restored.vaultId);
  let wallet: LocalWallet =
    existing ??
    (restored.kind === "seed"
      ? {
          ...newSeedWallet({ vaultId, name: restored.name, backup: "unbacked", now }),
          accounts: [],
        }
      : newImportedKeyWallet({ vaultId, backup: "unbacked", now }));
  if (restored.kind === "seed") {
    let seed: SeedWallet =
      wallet.kind === "seed"
        ? wallet
        : { ...wallet, kind: "seed", name: restored.name, accounts: [] };
    for (const account of restored.accounts) {
      const added = addDerivedAccount(seed, account.index, account.address);
      if (added.ok) seed = added.wallet;
    }
    wallet = seed;
  }
  return recordBackupEvent(wallet, "cloudBackedUp", now);
}

/** 改名（只有 seed 钱包有钱包名）。名字已规整过（`parseWalletName`）；同名不刷新对象。 */
export function renameSeedWallet(wallet: SeedWallet, name: string): SeedWallet {
  return wallet.name === name ? wallet : { ...wallet, name };
}

/** 钱包名上线前落盘的 seed 钱包（可能没有 `name`）——只出现在存量迁移的入口。 */
export type StoredSeedWallet = Omit<SeedWallet, "name"> & { readonly name?: string };

/**
 * 存量迁移（ADR-0181 决策 4，本机只迁一次）：没有钱包名的 seed 钱包按 `createdAt` 升序（同刻按 vaultId）补默认名 1..n，
 * 计数器置 n+1。已有名字的钱包原样保留，编号从已占用的最大默认编号之后接。
 */
export function migrateWalletNames(wallets: readonly (ImportedKeyWallet | StoredSeedWallet)[]): {
  readonly wallets: readonly LocalWallet[];
  readonly nextWalletNumber: number;
} {
  let counter = 1;
  const unnamed: StoredSeedWallet[] = [];
  for (const wallet of wallets) {
    if (wallet.kind !== "seed") continue;
    if (wallet.name === undefined) unnamed.push(wallet);
    else counter = Math.max(counter, (defaultWalletNumberOf(wallet.name) ?? 0) + 1);
  }
  unnamed.sort((a, b) => a.createdAt - b.createdAt || a.vaultId.localeCompare(b.vaultId));
  const names = new Map<Address, string>();
  for (const wallet of unnamed) {
    names.set(wallet.vaultId, defaultWalletName(counter));
    counter += 1;
  }
  return {
    wallets: wallets.map((wallet): LocalWallet => {
      if (wallet.kind !== "seed") return wallet;
      const name = wallet.name ?? names.get(wallet.vaultId);
      return { ...wallet, name: name ?? defaultWalletName(counter) };
    }),
    nextWalletNumber: counter,
  };
}
