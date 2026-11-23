// 本地钱包聚合的 domain 纯函数表驱动测试：备份状态机全部转移、`isBackedUp`、派生索引与共享 vault。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  absorbImport,
  addDerivedAccount,
  applyBackupEvent,
  defaultWalletName,
  defaultWalletNumberOf,
  isBackedUp,
  LOCAL_WALLET_ACCOUNT_LIMIT,
  migrateWalletNames,
  newImportedKeyWallet,
  newSeedWallet,
  nextDerivationIndex,
  parseWalletName,
  renameSeedWallet,
  WALLET_NAME_MAX_LENGTH,
  walletAddresses,
  walletContaining,
  type BackupEvent,
  type BackupState,
  type SeedWallet,
  type StoredSeedWallet,
} from "./localWallet";

function address(n: number): Address {
  return `0x${n.toString(16).padStart(40, "0")}` as Address;
}

const V = address(0xa0);

function seed(indices: readonly number[] = [0]): SeedWallet {
  let wallet = newSeedWallet({ vaultId: V, name: "Recovery phrase 1", backup: "unbacked", now: 1 });
  for (const index of indices.filter((i) => i !== 0)) {
    const added = addDerivedAccount(wallet, index, address(0xa0 + index));
    if (!added.ok) throw new Error(added.reason);
    wallet = added.wallet;
  }
  // 存量里被移出过 index-0 的钱包（旧版允许单删派生账户）：账户集不含 0，vaultId 仍是 index-0 地址
  return indices.includes(0)
    ? wallet
    : { ...wallet, accounts: wallet.accounts.filter((account) => account.index !== 0) };
}

describe("applyBackupEvent —— 备份状态机", () => {
  const table: readonly [BackupState, BackupEvent, BackupState][] = [
    ["unbacked", "manualVerified", "manualVerified"],
    ["unbacked", "cloudBackedUp", "cloudBacked"],
    ["unbacked", "cloudBackupLost", "unbacked"],
    ["manualVerified", "manualVerified", "manualVerified"],
    ["manualVerified", "cloudBackedUp", "fullyBacked"],
    ["manualVerified", "cloudBackupLost", "manualVerified"],
    ["cloudBacked", "manualVerified", "fullyBacked"],
    ["cloudBacked", "cloudBackedUp", "cloudBacked"],
    ["cloudBacked", "cloudBackupLost", "unbacked"],
    ["fullyBacked", "manualVerified", "fullyBacked"],
    ["fullyBacked", "cloudBackedUp", "fullyBacked"],
    ["fullyBacked", "cloudBackupLost", "manualVerified"],
  ];

  it.each(table)("%s + %s ⇒ %s", (from, event, to) => {
    expect(applyBackupEvent(from, event)).toBe(to);
  });

  it("表覆盖 4 态 × 3 事件的全部组合", () => {
    expect(new Set(table.map(([from, event]) => `${from}/${event}`)).size).toBe(12);
  });
});

describe("isBackedUp", () => {
  it.each([
    ["unbacked", false],
    ["manualVerified", true],
    ["cloudBacked", true],
    ["fullyBacked", true],
  ] as const)("%s ⇒ %s", (backup, expected) => {
    expect(
      isBackedUp(newSeedWallet({ vaultId: V, name: "Recovery phrase 1", backup, now: 1 })),
    ).toBe(expected);
    expect(isBackedUp(newImportedKeyWallet({ vaultId: V, backup, now: 1 }))).toBe(expected);
  });
});

describe("新建聚合", () => {
  it("seed：vaultId = index-0 地址，账户集只有 index 0", () => {
    const wallet = newSeedWallet({
      vaultId: V,
      name: "Recovery phrase 1",
      backup: "unbacked",
      now: 7,
    });
    expect(wallet).toEqual({
      kind: "seed",
      name: "Recovery phrase 1",
      vaultId: V,
      accounts: [{ index: 0, address: V }],
      backup: "unbacked",
      backupUpdatedAt: undefined,
      createdAt: 7,
    });
  });

  it("导入时已有备份（导入助记词）：备份时间戳 = 创建时间", () => {
    expect(
      newSeedWallet({ vaultId: V, name: "Recovery phrase 1", backup: "manualVerified", now: 7 })
        .backupUpdatedAt,
    ).toBe(7);
  });

  it("地址一律小写归一", () => {
    const mixed = "0xABCDEF0000000000000000000000000000000001" as Address;
    const wallet = newImportedKeyWallet({ vaultId: mixed, backup: "unbacked", now: 1 });
    expect(wallet.vaultId).toBe(mixed.toLowerCase());
    expect(walletAddresses(wallet)).toEqual([mixed.toLowerCase()]);
  });
});

describe("nextDerivationIndex —— 派生索引", () => {
  it.each([
    [[0], 1],
    [[0, 1], 2],
    [[0, 1, 2, 3], 4],
    // 取「当前最大索引 + 1」，不回填空位：新建账户永远不复活用户藏起来 / 移走的旧地址（ADR-0182 决策 4）。
    [[0, 2], 3],
    [[1, 2], 3],
    [[3], 4],
    [[], 0],
  ] as const)("已有 %j ⇒ %i", (indices, expected) => {
    expect(nextDerivationIndex(seed(indices))).toBe(expected);
  });
});

describe("addDerivedAccount —— 派生账户共享 vault", () => {
  it("新账户挂在同一 vaultId 下，按 index 有序，备份状态随 vault", () => {
    const backed = { ...seed([0]), backup: "manualVerified" as const };
    const result = addDerivedAccount(backed, 1, address(0xb1));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.wallet.vaultId).toBe(V);
    expect(result.wallet.accounts).toEqual([
      { index: 0, address: V },
      { index: 1, address: address(0xb1) },
    ]);
    expect(isBackedUp(result.wallet)).toBe(true);
    expect(walletContaining([result.wallet], address(0xb1))).toBe(result.wallet);
  });

  it(`到 ${LOCAL_WALLET_ACCOUNT_LIMIT} 条上限拒绝`, () => {
    const full = seed(Array.from({ length: LOCAL_WALLET_ACCOUNT_LIMIT }, (_, i) => i));
    expect(addDerivedAccount(full, LOCAL_WALLET_ACCOUNT_LIMIT, address(0xff))).toEqual({
      ok: false,
      reason: "accountLimitReached",
    });
  });

  it("索引已占用 / 地址已在本钱包 ⇒ 拒绝", () => {
    expect(addDerivedAccount(seed([0, 1]), 1, address(0xcc))).toEqual({
      ok: false,
      reason: "indexTaken",
    });
    expect(addDerivedAccount(seed([0]), 1, V)).toEqual({ ok: false, reason: "accountExists" });
  });
});

describe("walletContaining", () => {
  it("按任一账户地址（大小写无关）找到所属钱包；找不到 ⇒ undefined", () => {
    const imported = newImportedKeyWallet({ vaultId: address(0xc0), backup: "unbacked", now: 1 });
    const wallets = [seed([0, 1]), imported];

    expect(walletContaining(wallets, address(0xa1))?.vaultId).toBe(V);
    expect(walletContaining(wallets, address(0xc0).toUpperCase() as Address)).toBe(imported);
    expect(walletContaining(wallets, address(0xdd))).toBeUndefined();
  });
});

describe("absorbImport —— 导入落到已有钱包", () => {
  it("seed 钱包 index-0 移除过：再导入把 index-0 挂回来，其余账户与备份不丢", () => {
    const wallet = { ...seed([1, 2]), backup: "cloudBacked" as const };
    const next = absorbImport(wallet, "seed", 9, "Recovery phrase 9");
    expect(next.kind === "seed" && next.accounts.map((a) => a.index)).toEqual([0, 1, 2]);
    expect(next.backup).toBe("fullyBacked");
  });

  it("导入私钥钱包上再导入它的助记词：升级成 seed 钱包，备份状态并入手抄", () => {
    const imported = newImportedKeyWallet({ vaultId: V, backup: "cloudBacked", now: 1 });
    expect(absorbImport(imported, "seed", 9, "Recovery phrase 2")).toEqual({
      kind: "seed",
      name: "Recovery phrase 2",
      vaultId: V,
      accounts: [{ index: 0, address: V }],
      backup: "fullyBacked",
      backupUpdatedAt: 9,
      createdAt: 1,
    });
  });

  it("再导入一次私钥：钱包原样返回", () => {
    const imported = newImportedKeyWallet({ vaultId: V, backup: "unbacked", now: 1 });
    expect(absorbImport(imported, "importedKey", 9, "Recovery phrase 9")).toBe(imported);
    const full = seed([0, 1]);
    expect(absorbImport(full, "importedKey", 9, "Recovery phrase 9")).toBe(full);
  });
});

describe("钱包名", () => {
  it("默认名「Recovery phrase N」与反解（ADR-0182：用户可见的组叫助记词）", () => {
    expect(defaultWalletName(3)).toBe("Recovery phrase 3");
    expect(defaultWalletNumberOf("Recovery phrase 12")).toBe(12);
    expect(defaultWalletNumberOf("Recovery phrase 0")).toBeUndefined();
    expect(defaultWalletNumberOf("My Recovery phrase 2")).toBeUndefined();
    expect(defaultWalletNumberOf("Recovery phrase 2x")).toBeUndefined();
    expect(defaultWalletNumberOf("Recovery phrase 9007199254740990")).toBeUndefined();
    // 旧默认名不再被认作默认名（ADR-0182 决策 5：不留兼容层）
    expect(defaultWalletNumberOf("Wallet 2")).toBeUndefined();
  });

  it("parseWalletName：去空白；空 / 超 24 字（按 code point）拒", () => {
    expect(parseWalletName("  Savings ")).toEqual({ ok: true, name: "Savings" });
    expect(parseWalletName("   ")).toEqual({ ok: false, reason: "invalidName" });
    expect(parseWalletName("a".repeat(WALLET_NAME_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(parseWalletName("a".repeat(WALLET_NAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "invalidName",
    });
    // 24 个 emoji（48 个 UTF-16 单元）仍在上限内
    expect(parseWalletName("🐳".repeat(24))).toMatchObject({ ok: true });
  });

  it("renameSeedWallet：同名返回原对象", () => {
    const wallet = seed();
    expect(renameSeedWallet(wallet, "Recovery phrase 1")).toBe(wallet);
    expect(renameSeedWallet(wallet, "Cold").name).toBe("Cold");
  });
});

describe("migrateWalletNames —— 存量补名", () => {
  const stored = (vaultId: Address, createdAt: number, name?: string): StoredSeedWallet => {
    const { name: _omit, ...rest } = newSeedWallet({
      vaultId,
      name: "x",
      backup: "unbacked",
      now: createdAt,
    });
    return name === undefined ? rest : { ...rest, name };
  };

  it("按 createdAt 升序补 Recovery phrase 1..n，计数器置 n+1；导入私钥不占号", () => {
    const imported = newImportedKeyWallet({ vaultId: address(0xc0), backup: "unbacked", now: 5 });
    const result = migrateWalletNames([
      stored(address(0xa2), 30),
      imported,
      stored(address(0xa1), 10),
      stored(address(0xa3), 20),
    ]);
    const names = result.wallets.map((w) => (w.kind === "seed" ? w.name : null));
    expect(names).toEqual(["Recovery phrase 3", null, "Recovery phrase 1", "Recovery phrase 2"]);
    expect(result.nextWalletNumber).toBe(4);
  });

  it("同一创建时刻按 vaultId 定序（结果确定）", () => {
    const a = migrateWalletNames([stored(address(0xa2), 1), stored(address(0xa1), 1)]);
    const b = migrateWalletNames([stored(address(0xa1), 1), stored(address(0xa2), 1)]);
    const nameOf = (r: typeof a, id: Address) =>
      r.wallets.find((w) => w.vaultId === id && w.kind === "seed");
    expect(nameOf(a, address(0xa1))).toMatchObject({ name: "Recovery phrase 1" });
    expect(nameOf(b, address(0xa1))).toMatchObject({ name: "Recovery phrase 1" });
  });

  it("已有名字的原样保留，新编号从已占用的最大默认编号之后接；没有 seed 钱包 ⇒ 计数器 1", () => {
    const result = migrateWalletNames([
      stored(address(0xa1), 1, "Recovery phrase 5"),
      stored(address(0xa2), 2),
    ]);
    expect(result.wallets.map((w) => (w.kind === "seed" ? w.name : ""))).toEqual([
      "Recovery phrase 5",
      "Recovery phrase 6",
    ]);
    expect(result.nextWalletNumber).toBe(7);
    expect(migrateWalletNames([]).nextWalletNumber).toBe(1);
  });
});
