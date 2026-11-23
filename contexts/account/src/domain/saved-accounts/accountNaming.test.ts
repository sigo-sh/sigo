import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { defaultAccountName, derivedAccountName } from "./accountNaming";
import { addSavedAccount, EMPTY_SAVED_ACCOUNTS, type SavedAccounts } from "./savedAccount";

const addr = (n: number) => asAddress(`0x${n.toString(16).padStart(40, "0")}`);
const VAULT = addr(0xf0);

describe("defaultAccountName（ADR-0181 默认命名）", () => {
  it("派生账户 = Account {index+1}", () => {
    expect(derivedAccountName(0)).toBe("Account 1");
    expect(defaultAccountName({ kind: "localSeed", vaultId: VAULT, index: 4 }, [])).toBe(
      "Account 5",
    );
  });

  it("导入私钥 = Imported Account N，N 取最小未占用（删中间的回填）", () => {
    const source = { kind: "importedKey", vaultId: VAULT } as const;
    expect(defaultAccountName(source, [])).toBe("Imported Account 1");
    expect(defaultAccountName(source, ["Imported Account 1", "Account 1"])).toBe(
      "Imported Account 2",
    );
    expect(defaultAccountName(source, ["Imported Account 1", "Imported Account 3"])).toBe(
      "Imported Account 2",
    );
  });
});

describe("addSavedAccount 起名", () => {
  const imported = { kind: "importedKey", vaultId: VAULT } as const;

  it("入参昵称优先（去空白、截 24）；空白 ⇒ 默认规则", () => {
    const named = addSavedAccount(
      EMPTY_SAVED_ACCOUNTS,
      { address: addr(1), source: imported, nickname: `  ${"a".repeat(30)}  ` },
      1,
    );
    expect(named.state.accounts[0]?.nickname).toBe("a".repeat(24));
    const blank = addSavedAccount(
      EMPTY_SAVED_ACCOUNTS,
      { address: addr(2), source: imported, nickname: "   " },
      1,
    );
    expect(blank.state.accounts[0]?.nickname).toBe("Imported Account 1");
  });

  it("已在列表的账户昵称不改（含存量未起名）", () => {
    const state: SavedAccounts = {
      accounts: [
        {
          address: addr(1),
          source: imported,
          nickname: undefined,
          addedAt: 1,
          lastUsedAt: 1,
          hidden: false,
        },
      ],
      activeAddress: undefined,
    };
    const again = addSavedAccount(state, { address: addr(1), source: imported, nickname: "x" }, 2);
    expect(again.outcome).toBe("existing");
    expect(again.state.accounts[0]?.nickname).toBeUndefined();
  });
});
