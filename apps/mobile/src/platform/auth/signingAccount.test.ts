import { describe, expect, it } from "vitest";

import type { SavedAccounts } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import type { ReadIdentity } from "./readIdentityContext";
import { signingAccount } from "./signingAccount";

const ADDRESS = asAddress("0x" + "a".repeat(40));
const OTHER = asAddress("0x" + "b".repeat(40));
const VAULT = asAddress("0x" + "d".repeat(40));

function identity(overrides: Partial<Extract<ReadIdentity, { status: "authenticated" }>> = {}) {
  return {
    status: "authenticated",
    address: ADDRESS,
    loginMethod: "localWallet",
    provenance: "live",
    ...overrides,
  } as const satisfies ReadIdentity;
}

function saved(source: SavedAccounts["accounts"][number]["source"]): SavedAccounts {
  return {
    accounts: [{ address: ADDRESS, source, addedAt: 1, lastUsedAt: 1 }] as never,
    activeAddress: ADDRESS,
  };
}

const EMPTY: SavedAccounts = { accounts: [], activeAddress: undefined };

describe("signingAccount", () => {
  it("非 live 身份不进签名栈（ADR-0141 决策 4）", () => {
    const accounts = saved({ kind: "localSeed", vaultId: VAULT, index: 0 });
    expect(signingAccount(identity({ provenance: "restored" }), accounts)).toBeNull();
    expect(signingAccount({ status: "loading", address: undefined }, accounts)).toBeNull();
  });

  it("活跃已保存账户与 live 身份同址 ⇒ 用它的来源", () => {
    const accounts = saved({ kind: "localSeed", vaultId: VAULT, index: 0 });
    expect(signingAccount(identity(), accounts)).toMatchObject({
      address: ADDRESS,
      source: { kind: "localSeed", vaultId: VAULT, index: 0 },
    });
  });

  it("列表里没有同址的活跃账户 ⇒ 不签（绝不拿别的账户的来源）", () => {
    expect(signingAccount(identity(), EMPTY)).toBeNull();
    expect(
      signingAccount(identity({ address: OTHER }), saved({ kind: "importedKey", vaultId: VAULT })),
    ).toBeNull();
  });
});
