import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { SavedAccount } from "../../domain/saved-accounts/savedAccount";
import { accountsAwaitingCloudBackup, cloudBackupAccounts } from "./cloudBackupAccounts";

const K2 = "0x00000000000000000000000000000000000000bb" as Address;
const A = "0x00000000000000000000000000000000000000aa" as Address;

function saved(address: Address, source: SavedAccount["source"], nickname: string, hidden = false) {
  return { address, source, nickname, addedAt: 1, lastUsedAt: 1, hidden } satisfies SavedAccount;
}

describe("cloudBackupAccounts", () => {
  it("按地址给账户名与隐藏状态（大小写不敏感）；观察地址已删除，恒为空列", () => {
    const snapshot = cloudBackupAccounts([
      saved(A, { kind: "localSeed", vaultId: A, index: 0 }, "Cold", true),
      saved(K2, { kind: "importedKey", vaultId: K2 }, "Key"),
    ]);

    expect(snapshot.accountOf(A.toUpperCase().replace("0X", "0x") as Address)).toEqual({
      name: "Cold",
      hidden: true,
    });
    expect(snapshot.accountOf("0x0000000000000000000000000000000000000001" as Address)).toBe(
      undefined,
    );
  });
});

describe("accountsAwaitingCloudBackup", () => {
  const K = "0x00000000000000000000000000000000000000cc" as Address;
  const accounts = [
    saved(A, { kind: "localSeed", vaultId: A, index: 0 }, "Main"),
    saved(
      "0x00000000000000000000000000000000000000a1" as Address,
      {
        kind: "localSeed",
        vaultId: A,
        index: 1,
      },
      "Second",
    ),
    saved(K, { kind: "importedKey", vaultId: K }, "Key"),
  ];

  it("秘密还在队列里的钱包名下全部账户；只差元数据不算", () => {
    expect(
      accountsAwaitingCloudBackup(
        [
          { vaultId: A, kind: "seed", removal: false },
          { vaultId: K, kind: "walletMetadata", removal: false },
        ],
        accounts,
      ),
    ).toBe(2);
    expect(
      accountsAwaitingCloudBackup(
        [{ vaultId: K, kind: "walletMetadata", removal: false }],
        accounts,
      ),
    ).toBe(0);
  });
});
