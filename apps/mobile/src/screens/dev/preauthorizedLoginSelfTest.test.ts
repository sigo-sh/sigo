import { describe, expect, it, vi } from "vitest";

import type { SavedAccount, SavedAccounts } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";
import { KeyVaultError } from "@sigla/wallet/shell";

import type { SignInPreauthorization } from "../../../modules/sigla-key-vault/src";
import {
  runPreauthorizationRejections,
  runPreauthorizedLoginSelfTest,
  type PreauthorizedLoginSelfTestDeps,
} from "./preauthorizedLoginSelfTest";

const VAULT = asAddress("0x9893a1b2c3d4e5f60718293a4b5c6d7e8f901234");
const DERIVED = asAddress("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const SIGNATURE = `0x${"ab".repeat(65)}` as const;
const TOKEN = "A".repeat(43);

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

function accounts(kind: "localSeed" | "importedKey"): SavedAccounts {
  const source =
    kind === "localSeed" ? { kind, vaultId: VAULT, index: 0 } : { kind, vaultId: VAULT };
  const account: SavedAccount = {
    address: VAULT,
    source,
    nickname: undefined,
    addedAt: 1,
    lastUsedAt: 1,
    hidden: false,
  };
  return { accounts: [account], activeAddress: VAULT } as SavedAccounts;
}

function harness(
  overrides: { kind?: "localSeed" | "importedKey"; vault?: Partial<SignInPreauthorization> } = {},
) {
  const calls: string[] = [];
  // 原生暂存的语义：派生签发一张，签名取走即无
  let pending = false;
  const vault: SignInPreauthorization = {
    deriveAccount: vi.fn(async () => {
      pending = true;
      return { address: DERIVED, signInAuthorized: true };
    }),
    confirmNewAccount: vi.fn(async () => {
      throw new KeyVaultError("ERR_VAULT_POLICY_REJECTED", "not new", "NotNewAccount");
    }),
    signIn: vi.fn(async () => {
      if (!pending)
        throw new KeyVaultError("ERR_VAULT_POLICY_REJECTED", "none", "NoLoginPreauthorization");
      pending = false;
      return SIGNATURE;
    }),
    discard: vi.fn(async () => undefined),
    ...overrides.vault,
  };
  let clock = 0;
  const deps: PreauthorizedLoginSelfTestDeps = {
    platform: "ios",
    apiOrigin: "https://api.testnet.sigla.pro",
    accounts: () => accounts(overrides.kind ?? "localSeed"),
    fetch: vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace("https://api.testnet.sigla.pro/api/user/v1", "");
      const method = init?.method ?? "GET";
      calls.push(`${method} ${path}`);
      if (path === "/auth/challenges")
        return Promise.resolve(json(201, { challengeId: `c${calls.length}`, message: "siwe" }));
      if (path === "/auth/session" && method === "POST")
        return Promise.resolve(json(201, { accessToken: TOKEN }));
      if (path === "/me")
        return Promise.resolve(json(200, { walletAddress: DERIVED, userId: "u" }));
      return Promise.resolve(json(204));
    }) as typeof fetch,
    now: () => (clock += 100),
    signInPreauthorization: vault,
    randomIndex: () => 4242,
  };
  return { deps, vault, calls };
}

describe("runPreauthorizedLoginSelfTest", () => {
  it("派生一次确认 → 取挑战 → 凭预授权签名 → 会话核对 → 再用即拒 → 退出", async () => {
    const { deps, vault, calls } = harness();
    const checks = await runPreauthorizedLoginSelfTest(deps);
    expect(checks.map((check) => [check.id, check.pass])).toEqual([
      ["preauth-login", true],
      ["preauth-login-single-use", true],
    ]);
    expect(vault.deriveAccount).toHaveBeenCalledWith(VAULT, 4242);
    expect(vault.signIn).toHaveBeenNthCalledWith(1, DERIVED, "siwe", "c1");
    expect(calls).toEqual([
      "POST /auth/challenges",
      "POST /auth/session",
      "GET /me",
      "POST /auth/challenges",
      "DELETE /auth/session",
    ]);
    expect(vault.discard).toHaveBeenCalledOnce();
  });

  it("没拿到预授权（重复派生）⇒ 不取挑战", async () => {
    const { deps, calls } = harness({
      vault: { deriveAccount: vi.fn(async () => ({ address: DERIVED, signInAuthorized: false })) },
    });
    const [check] = await runPreauthorizedLoginSelfTest(deps);
    expect(check?.pass).toBe(false);
    expect(calls).toEqual([]);
  });

  it("平台未开放 / 非助记词账户 ⇒ 直接 FAIL，不碰金库", async () => {
    const off = harness();
    expect(
      (
        await runPreauthorizedLoginSelfTest({
          ...off.deps,
          signInPreauthorization: undefined,
        })
      )[0]?.pass,
    ).toBe(false);
    const imported = harness({ kind: "importedKey" });
    expect((await runPreauthorizedLoginSelfTest(imported.deps))[0]?.pass).toBe(false);
    expect(imported.vault.deriveAccount).not.toHaveBeenCalled();
  });
});

describe("runPreauthorizationRejections", () => {
  it("老账户换不到预授权，暂存里也没有可用的", async () => {
    const { deps } = harness();
    const checks = await runPreauthorizationRejections(deps);
    expect(checks.map((check) => [check.id, check.pass])).toEqual([
      ["preauth-not-new-account", true],
      ["preauth-none-pending", true],
    ]);
  });
});
