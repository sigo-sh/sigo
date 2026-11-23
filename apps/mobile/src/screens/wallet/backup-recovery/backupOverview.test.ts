import { describe, expect, it } from "vitest";

import type { AccountSource, SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { ImportedKeyWallet, LocalWallet, SeedWallet } from "@sigla/wallet";
import { localWalletViewOf } from "@sigla/wallet/testing";

import { buildBackupOverview } from "./backupOverview";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;

function saved(n: number, source: AccountSource, hidden = false): SavedAccount {
  return { address: addr(n), source, nickname: undefined, addedAt: n, lastUsedAt: n, hidden };
}

const derived = (n: number, vault: number, index: number, hidden = false) =>
  saved(n, { kind: "localSeed", vaultId: addr(vault), index }, hidden);

function seedWallet(vault: number, backup: SeedWallet["backup"], updatedAt?: number): SeedWallet {
  return {
    kind: "seed",
    name: `Recovery phrase ${vault}`,
    vaultId: addr(vault),
    accounts: [{ index: 0, address: addr(vault) }],
    backup,
    backupUpdatedAt: updatedAt,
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

/** 生产装配同口径：本地钱包先过 wallet 读模型再投影。 */
function overviewOf(input: {
  readonly accounts: readonly SavedAccount[];
  readonly wallets: readonly LocalWallet[];
}) {
  return buildBackupOverview({
    accounts: input.accounts,
    wallets: input.wallets.map((wallet) => localWalletViewOf(wallet)),
  });
}

describe("buildBackupOverview（Backup & recovery 中枢，SIGLA-1548）", () => {
  it("按助记词列出账户数（含隐藏）与备份态，未备份的标风险；按创建先后排", () => {
    const overview = overviewOf({
      accounts: [derived(0x11, 0xb0, 0), derived(0x12, 0xb0, 1, true), derived(0x21, 0xa0, 0)],
      wallets: [seedWallet(0xb0, "fullyBacked"), seedWallet(0xa0, "unbacked")],
    });

    expect(
      overview.phrases.map((phrase) => [
        phrase.vaultId,
        phrase.accountCount,
        phrase.backup,
        phrase.atRisk,
      ]),
    ).toEqual([
      [addr(0xa0), 1, "unbacked", true],
      [addr(0xb0), 2, "fullyBacked", false],
    ]);
  });

  it("风险账户 = 能签名、所属钱包未备份（含隐藏）；N accounts 含隐藏", () => {
    const overview = overviewOf({
      accounts: [
        derived(0x11, 0xa0, 0),
        derived(0x12, 0xa0, 1, true),
        saved(0x40, { kind: "importedKey", vaultId: addr(0x40) }),
        derived(0x21, 0xb0, 0),
      ],
      wallets: [
        seedWallet(0xa0, "unbacked"),
        keyWallet(0x40, "unbacked"),
        seedWallet(0xb0, "manualVerified"),
      ],
    });

    expect(overview.status).toBe("atRisk");
    expect(overview.atRiskAccounts).toBe(3);
    // 能签名 4（含隐藏 0x12）
    expect(overview.signingAccounts).toBe(4);
    expect(overview.hasHiddenSigningAccounts).toBe(true);
    expect(overview.keys).toEqual([
      {
        vaultId: addr(0x40),
        account: expect.objectContaining({ address: addr(0x40) }),
        backup: "unbacked",
        withoutCloud: { backup: "unbacked", backedUp: false },
        atRisk: true,
      },
    ]);
  });

  it("全部已备份 ⇒ backedUp，带最近一次备份时间；有云备份腿才出改密码入口", () => {
    const manualOnly = overviewOf({
      accounts: [derived(0x11, 0xa0, 0)],
      wallets: [seedWallet(0xa0, "manualVerified", 5)],
    });
    expect(manualOnly).toMatchObject({
      status: "backedUp",
      lastBackupAt: 5,
    });

    const cloud = overviewOf({
      accounts: [derived(0x11, 0xa0, 0), derived(0x21, 0xb0, 0)],
      wallets: [seedWallet(0xa0, "manualVerified", 5), seedWallet(0xb0, "cloudBacked", 9)],
    });
    expect(cloud).toMatchObject({ status: "backedUp", lastBackupAt: 9 });
  });

  it("本机没有助记词 / 私钥 ⇒ nothingToBackUp", () => {
    const overview = overviewOf({
      accounts: [],
      wallets: [],
    });

    expect(overview).toMatchObject({ status: "nothingToBackUp", phrases: [], keys: [] });
  });
});
