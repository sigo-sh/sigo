import { describe, expect, it } from "vitest";

import type { AccountSource, SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { ImportedKeyWallet, LocalWallet, SeedWallet } from "@sigla/wallet";
import { localWalletViewOf } from "@sigla/wallet/testing";

import { buildResetItems, countResetRisks } from "./resetWalletItems";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;

function saved(n: number, source: AccountSource, nickname?: string): SavedAccount {
  return { address: addr(n), source, nickname, addedAt: n, lastUsedAt: n, hidden: false };
}

function seedWallet(vault: number, backup: SeedWallet["backup"]): SeedWallet {
  return {
    kind: "seed",
    name: `Wallet ${vault}`,
    vaultId: addr(vault),
    accounts: [{ index: 0, address: addr(vault) }],
    backup,
    backupUpdatedAt: undefined,
    createdAt: vault,
  };
}

function keyWallet(vault: number, backup: ImportedKeyWallet["backup"]): ImportedKeyWallet {
  return {
    kind: "importedKey",
    vaultId: addr(vault),
    backup,
    backupUpdatedAt: undefined,
    createdAt: vault,
  };
}

const nameOf = (account: SavedAccount) => account.nickname ?? "Account";

/** 生产装配同口径：本地钱包先过 wallet 读模型再投影。 */
function itemsOf(input: {
  readonly accounts: readonly SavedAccount[];
  readonly wallets: readonly LocalWallet[];
  readonly displayNameOf: (account: SavedAccount) => string;
}) {
  return buildResetItems({
    ...input,
    wallets: input.wallets.map((wallet) => localWalletViewOf(wallet)),
  });
}

describe("buildResetItems（重置钱包逐项可找回性，SIGLA-1531）", () => {
  it("助记词钱包按备份态分档：云备份 / 只手抄 = 安全，未备份 = 风险并给就地备份", () => {
    const items = itemsOf({
      accounts: [
        saved(1, { kind: "localSeed", vaultId: addr(1), index: 0 }),
        saved(2, { kind: "localSeed", vaultId: addr(1), index: 1 }),
      ],
      wallets: [
        seedWallet(1, "fullyBacked"),
        seedWallet(3, "manualVerified"),
        seedWallet(4, "unbacked"),
      ],
      displayNameOf: nameOf,
    });

    expect(items.map((item) => [item.name, item.state, item.action])).toEqual([
      ["Wallet 1", "cloud", undefined],
      ["Wallet 3", "manual", undefined],
      ["Wallet 4", "risk", "backUp"],
    ]);
    expect(items[0]).toMatchObject({ kind: "seedWallet", accountCount: 2, vaultId: addr(1) });
    expect(items[2]).toMatchObject({ accountCount: 0, vaultId: addr(4) });
  });

  it("隐藏账户照常计入所属助记词的账户数（SIGLA-1547：重置清单不跳过隐藏账户）", () => {
    const items = itemsOf({
      accounts: [
        saved(1, { kind: "localSeed", vaultId: addr(1), index: 0 }),
        { ...saved(2, { kind: "localSeed", vaultId: addr(1), index: 1 }), hidden: true },
      ],
      wallets: [seedWallet(1, "unbacked")],
      displayNameOf: nameOf,
    });

    expect(items[0]).toMatchObject({ kind: "seedWallet", accountCount: 2, state: "risk" });
  });

  it("导入私钥：同助记词——未备份给 Back up；云备份 / 手抄无动作；名字取账户展示名", () => {
    const items = itemsOf({
      accounts: [
        saved(10, { kind: "importedKey", vaultId: addr(10) }, "Cold key"),
        saved(11, { kind: "importedKey", vaultId: addr(11) }, "Hot key"),
        saved(12, { kind: "importedKey", vaultId: addr(12) }, "Paper key"),
      ],
      wallets: [
        keyWallet(10, "unbacked"),
        keyWallet(11, "cloudBacked"),
        keyWallet(12, "manualVerified"),
      ],
      displayNameOf: nameOf,
    });

    expect(items.map((item) => [item.name, item.state, item.action, item.vaultId])).toEqual([
      ["Cold key", "risk", "backUp", addr(10)],
      ["Hot key", "cloud", undefined, addr(11)],
      ["Paper key", "manual", undefined, addr(12)],
    ]);
  });

  it("没挂账户的本机钱包也逐项列出（重置会一并销毁它）", () => {
    const items = itemsOf({
      accounts: [],
      wallets: [seedWallet(5, "unbacked")],
      displayNameOf: nameOf,
    });
    expect(items[0]).toMatchObject({ kind: "seedWallet", state: "risk", accountCount: 0 });
  });

  it("countResetRisks 只数永久丢失项", () => {
    const items = itemsOf({
      accounts: [saved(10, { kind: "importedKey", vaultId: addr(10) })],
      wallets: [seedWallet(1, "unbacked"), seedWallet(2, "cloudBacked"), keyWallet(10, "unbacked")],
      displayNameOf: nameOf,
    });
    expect(countResetRisks(items)).toBe(2);
  });
});
