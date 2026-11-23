import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { backupWalletRecord } from "./backupMetadata";
import {
  adoptRestoredBackup,
  newImportedKeyWallet,
  newSeedWallet,
  type SeedWallet,
} from "./localWallet";

const A0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
const A1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
const A4 = "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65" as Address;

const seed = (accounts: SeedWallet["accounts"], backup: SeedWallet["backup"] = "unbacked") => ({
  ...newSeedWallet({ vaultId: A0, name: "Wallet 1", backup, now: 1 }),
  accounts,
});

describe("backupWalletRecord", () => {
  it("seed 钱包按挂着的派生账户逐个记索引，账户名与隐藏状态由调用方按地址带入，助记词名随之", () => {
    const wallet = seed([
      { index: 0, address: A0 },
      { index: 4, address: A4 },
    ]);
    const states = new Map([
      [A0, { name: "Main", hidden: false }],
      [A4, { name: undefined, hidden: true }],
    ]);

    expect(backupWalletRecord(wallet, (address) => states.get(address))).toEqual({
      vaultId: A0,
      kind: "seed",
      walletName: "Wallet 1",
      accounts: [
        { index: 0, name: "Main", hidden: false },
        { index: 4, name: undefined, hidden: true },
      ],
    });
  });

  it("不在已保存账户列表里的账户：默认名、可见", () => {
    expect(backupWalletRecord(seed([{ index: 1, address: A1 }]), () => undefined).accounts).toEqual(
      [{ index: 1, name: undefined, hidden: false }],
    );
  });

  it("账户全移除过的 seed 钱包记 index 0；导入私钥恰为 index 0、无助记词名、不可隐藏", () => {
    expect(backupWalletRecord(seed([]), () => undefined).accounts).toEqual([
      { index: 0, name: undefined, hidden: false },
    ]);
    const imported = newImportedKeyWallet({ vaultId: A1, backup: "unbacked", now: 1 });
    expect(backupWalletRecord(imported, () => ({ name: "Old", hidden: true }))).toEqual({
      vaultId: A1,
      kind: "importedKey",
      walletName: undefined,
      accounts: [{ index: 0, name: "Old", hidden: false }],
    });
  });
});

describe("adoptRestoredBackup", () => {
  it("新设备：建 seed 钱包、挂上恢复出的账户（按索引排序）、记云端腿", () => {
    const wallet = adoptRestoredBackup(
      undefined,
      {
        vaultId: A0,
        kind: "seed",
        name: "Wallet 3",
        accounts: [
          { index: 4, address: A4 },
          { index: 0, address: A0 },
        ],
      },
      7,
    );
    expect(wallet).toEqual({
      kind: "seed",
      name: "Wallet 3",
      vaultId: A0,
      accounts: [
        { index: 0, address: A0 },
        { index: 4, address: A4 },
      ],
      backup: "cloudBacked",
      backupUpdatedAt: 7,
      createdAt: 7,
    });
  });

  it("本机已有：只补挂缺的账户、备份腿叠加；导入私钥钱包恢复出 seed ⇒ 升级", () => {
    const existing = seed([{ index: 0, address: A0 }], "manualVerified");
    const merged = adoptRestoredBackup(
      existing,
      {
        vaultId: A0,
        kind: "seed",
        name: "Wallet 3",
        accounts: [
          { index: 0, address: A0 },
          { index: 1, address: A1 },
        ],
      },
      9,
    );
    expect(merged).toMatchObject({ backup: "fullyBacked", accounts: [{ index: 0 }, { index: 1 }] });

    const imported = newImportedKeyWallet({ vaultId: A0, backup: "unbacked", now: 1 });
    expect(
      adoptRestoredBackup(
        imported,
        { vaultId: A0, kind: "seed", name: "Wallet 3", accounts: [{ index: 0, address: A0 }] },
        9,
      ),
    ).toMatchObject({ kind: "seed", backup: "cloudBacked", accounts: [{ index: 0, address: A0 }] });
  });
});
