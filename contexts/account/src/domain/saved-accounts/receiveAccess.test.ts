/**
 * 资金入口硬门 + 来源分流（SIGLA-1483，原型 reducer `openReceive`）：给定活跃账户、本机已保存账户与本地钱包元数据，
 * 断言收款屏该拒、该弹回备份还是该开，以及开时列哪几条路径。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import type { BackupState, LocalWallet } from "@sigla/wallet";

import type { AccountSource } from "./accountSource";
import { RECEIVE_ROUTES, receiveAccess } from "./receiveAccess";
import type { SavedAccount } from "./savedAccount";

const VAULT = "0x1111111111111111111111111111111111111111" as Address;
const KEY = "0x2222222222222222222222222222222222222222" as Address;
const OTHER = "0x3333333333333333333333333333333333333333" as Address;

function account(address: Address, source: AccountSource): SavedAccount {
  return { address, source, nickname: undefined, addedAt: 0, lastUsedAt: 0, hidden: false };
}

function seedWallet(backup: BackupState): LocalWallet {
  return {
    kind: "seed",
    name: "Wallet 1",
    vaultId: VAULT,
    accounts: [
      { index: 0, address: VAULT },
      { index: 1, address: OTHER },
    ],
    backup,
    backupUpdatedAt: undefined,
    createdAt: 0,
  };
}

const LOCAL_SEED = account(VAULT, { kind: "localSeed", vaultId: VAULT, index: 0 });
const IMPORTED = account(OTHER, { kind: "importedKey", vaultId: OTHER });

describe("receiveAccess — 资金入口硬门", () => {
  it.each<BackupState>(["unbacked"])("本地钱包 %s ⇒ 弹回备份屏（带 vaultId）", (backup) => {
    expect(
      receiveAccess({
        account: LOCAL_SEED,
        savedAccounts: [LOCAL_SEED],
        localWallets: [seedWallet(backup)],
      }),
    ).toEqual({ kind: "backupRequired", vaultId: VAULT });
  });

  it.each<BackupState>(["manualVerified", "cloudBacked", "fullyBacked"])(
    "本地钱包 %s ⇒ 开（任一条备份腿即解锁）",
    (backup) => {
      expect(
        receiveAccess({
          account: LOCAL_SEED,
          savedAccounts: [LOCAL_SEED],
          localWallets: [seedWallet(backup)],
        }).kind,
      ).toBe("open");
    },
  );

  it("派生账户（index 1）共享 vault 的备份状态", () => {
    const derived = account(OTHER, { kind: "localSeed", vaultId: VAULT, index: 1 });
    expect(
      receiveAccess({
        account: derived,
        savedAccounts: [derived],
        localWallets: [seedWallet("unbacked")],
      }),
    ).toEqual({ kind: "backupRequired", vaultId: VAULT });
    expect(
      receiveAccess({
        account: derived,
        savedAccounts: [derived],
        localWallets: [seedWallet("manualVerified")],
      }).kind,
    ).toBe("open");
  });

  it("导入私钥同受硬门", () => {
    const imported = account(KEY, { kind: "importedKey", vaultId: KEY });
    const wallet: LocalWallet = {
      kind: "importedKey",
      vaultId: KEY,
      backup: "unbacked",
      backupUpdatedAt: undefined,
      createdAt: 0,
    };
    expect(
      receiveAccess({ account: imported, savedAccounts: [imported], localWallets: [wallet] }),
    ).toEqual({ kind: "backupRequired", vaultId: KEY });
  });

  it("本地钱包元数据还没读回 ⇒ pending（不先放出地址）", () => {
    expect(
      receiveAccess({ account: LOCAL_SEED, savedAccounts: [LOCAL_SEED], localWallets: undefined }),
    ).toEqual({ kind: "pending" });
  });

  it("本地来源但本机没有它的钱包元数据 ⇒ fail closed，不开", () => {
    expect(
      receiveAccess({ account: LOCAL_SEED, savedAccounts: [LOCAL_SEED], localWallets: [] }),
    ).toEqual({ kind: "walletMissing" });
  });
});

describe("receiveAccess — 路径", () => {
  const backed = [seedWallet("manualVerified")];

  it("本机另有能签的账户 ⇒ 四条路径，顺序 1→2→3→4", () => {
    expect(
      receiveAccess({
        account: LOCAL_SEED,
        savedAccounts: [LOCAL_SEED, IMPORTED],
        localWallets: backed,
      }),
    ).toEqual({ kind: "open", routes: RECEIVE_ROUTES });
    expect(RECEIVE_ROUTES).toEqual(["arbitrumUsdc", "unit", "otherAccount", "hyperEvmUsdc"]);
  });

  it("本机没有别的能签账户（只有它自己）⇒ 不列「本机另一账户」", () => {
    expect(
      receiveAccess({
        account: LOCAL_SEED,
        savedAccounts: [LOCAL_SEED],
        localWallets: backed,
      }),
    ).toEqual({ kind: "open", routes: ["arbitrumUsdc", "unit", "hyperEvmUsdc"] });
  });
});
