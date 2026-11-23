import { describe, expect, it, vi } from "vitest";

import type { SavedAccount, SavedAccounts } from "@sigla/account";
import { asAddress, type Address } from "@sigla/shared-kernel";

import type { VaultBatchStep, VaultStepSignature } from "../../../modules/sigla-key-vault/src";
import { runUserLoginSelfTest, type UserLoginSelfTestDeps } from "./userLoginSelfTest";

const MASTER = asAddress("0x9893a1b2c3d4e5f60718293a4b5c6d7e8f901234");
const OTHER = asAddress("0x68ca000000000000000000000000000000000001");
const CHALLENGE_ID = "6f41ba52-44f2-4d60-9719-83c34a63d84d";
const SIGNATURE = `0x${"ab".repeat(65)}`;
const TOKEN = "A".repeat(43);
const AGENT = "0x1111111111111111111111111111111111111111";
const NOW = 1_792_656_060_000;
const DAY_MS = 86_400_000;

function account(address: Address, kind: "localSeed" | "importedKey"): SavedAccount {
  const source =
    kind === "localSeed" ? { kind, vaultId: address, index: 0 } : { kind, vaultId: address };
  return { address, source, nickname: undefined, addedAt: 1, lastUsedAt: 1, hidden: false };
}

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

interface Harness {
  deps: UserLoginSelfTestDeps;
  calls: string[];
  state: { accounts: SavedAccounts };
  confirmAndSign: ReturnType<typeof vi.fn>;
}

function harness(
  overrides: {
    kind?: "localSeed" | "importedKey";
    meAddress?: string;
    onSign?: () => void;
    onSession?: () => void;
    signError?: Error;
    signatures?: VaultStepSignature[];
    verifyTypedData?: UserLoginSelfTestDeps["verifyTypedData"];
    deleteKey?: UserLoginSelfTestDeps["deleteKey"];
  } = {},
): Harness {
  const calls: string[] = [];
  const state = {
    accounts: {
      accounts: [account(MASTER, overrides.kind ?? "localSeed"), account(OTHER, "importedKey")],
      activeAddress: MASTER,
    } as SavedAccounts,
  };
  const confirmAndSign = vi.fn((_address: string, _steps: VaultBatchStep[]) => {
    overrides.onSign?.();
    if (overrides.signError) return Promise.reject(overrides.signError);
    return Promise.resolve(
      overrides.signatures ?? [
        { kind: "personalMessage" as const, signature: SIGNATURE as `0x${string}` },
      ],
    );
  });
  const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = url.replace("https://api.testnet.sigla.pro/api/user/v1", "");
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    calls.push(`${method} ${path}${auth ? " (bearer)" : ""}`);
    if (path === "/auth/challenges")
      return Promise.resolve(
        json(201, { challengeId: CHALLENGE_ID, message: "siwe", expiresAt: "x" }),
      );
    if (path === "/auth/session" && method === "POST") {
      overrides.onSession?.();
      return Promise.resolve(
        json(201, { accessToken: TOKEN, tokenType: "Bearer", expiresAt: "x", user: {} }),
      );
    }
    if (path === "/me")
      return Promise.resolve(
        json(200, { userId: "u-1", walletAddress: overrides.meAddress ?? MASTER }),
      );
    if (path === "/auth/session" && method === "DELETE") return Promise.resolve(json(204));
    return Promise.resolve(json(404, { error: "ROUTE_NOT_FOUND" }));
  });
  const deps: UserLoginSelfTestDeps = {
    platform: "ios",
    apiOrigin: "https://api.testnet.sigla.pro",
    accounts: () => state.accounts,
    confirmAndSign,
    fetch: fetchImpl as unknown as typeof fetch,
    createSilentKey: () => Promise.resolve(AGENT),
    deleteKey: overrides.deleteKey ?? (() => Promise.resolve()),
    verifyTypedData: overrides.verifyTypedData ?? (() => Promise.resolve(true)),
    now: () => NOW,
    randomSuffix: () => "abcd23",
  };
  return { deps, calls, state, confirmAndSign };
}

function switchAccount(state: Harness["state"]) {
  state.accounts = { ...state.accounts, activeAddress: OTHER };
}

describe("runUserLoginSelfTest", () => {
  it.each(["localSeed", "importedKey"] as const)(
    "%s：所选账户的 master 签一份登录原文 → 兑换 → /me 核对本人 → 退出",
    async (kind) => {
      const { deps, calls, confirmAndSign } = harness({ kind });
      const [result] = await runUserLoginSelfTest(deps);
      expect(result?.pass).toBe(true);
      expect(result?.detail).toContain(`kind=${kind}`);
      expect(confirmAndSign).toHaveBeenCalledWith(MASTER.toLowerCase(), [
        { kind: "siweLogin", message: "siwe", requestId: CHALLENGE_ID },
      ]);
      expect(calls).toEqual([
        "POST /auth/challenges",
        "POST /auth/session",
        "GET /me (bearer)",
        "DELETE /auth/session (bearer)",
      ]);
    },
  );

  it("凭据不出现在结果里", async () => {
    const { deps } = harness();
    const results = await runUserLoginSelfTest(deps);
    expect(JSON.stringify(results)).not.toContain(TOKEN);
  });

  it("iOS / Android 之外的平台入口关闭", async () => {
    const { deps, calls } = harness();
    const [result] = await runUserLoginSelfTest({ ...deps, platform: "web" });
    expect(result?.pass).toBe(false);
    expect(calls).toEqual([]);
  });

  describe("扫码配对三步批（SIGLA-1702）", () => {
    const threeSignatures: VaultStepSignature[] = [
      { kind: "personalMessage", signature: SIGNATURE as `0x${string}` },
      { kind: "typedData", signature: SIGNATURE as `0x${string}` },
      { kind: "typedData", signature: SIGNATURE as `0x${string}` },
    ];

    it("一次确认签 siweLogin + 设备 agent（30 天）+ builder fee，验签后兑换会话、删临时 agent key", async () => {
      const deleteKey = vi.fn(() => Promise.resolve());
      const verifyTypedData = vi.fn(() => Promise.resolve(true));
      const { deps, calls, confirmAndSign } = harness({
        signatures: threeSignatures,
        verifyTypedData,
        deleteKey,
      });

      const [result] = await runUserLoginSelfTest(deps, "pairedBatch");

      expect(result).toMatchObject({ id: "user-login-paired-batch", pass: true });
      const steps: VaultBatchStep[] = confirmAndSign.mock.calls[0]?.[1] ?? [];
      expect(steps.map((step) => step.kind)).toEqual(["siweLogin", "typedData", "typedData"]);
      const [agent, fee] = steps.slice(1).map((step) =>
        step.kind === "typedData"
          ? (JSON.parse(step.typedDataJson) as {
              primaryType: string;
              message: Record<string, unknown>;
            })
          : undefined,
      );
      expect(agent?.primaryType).toBe("HyperliquidTransaction:ApproveAgent");
      expect(agent?.message).toMatchObject({
        hyperliquidChain: "Testnet",
        agentAddress: AGENT,
        agentName: `sigla-abcd23 valid_until ${NOW + 30 * DAY_MS}`,
      });
      expect(fee?.primaryType).toBe("HyperliquidTransaction:ApproveBuilderFee");
      expect(verifyTypedData).toHaveBeenCalledTimes(2);
      expect(calls).toEqual([
        "POST /auth/challenges",
        "POST /auth/session",
        "GET /me (bearer)",
        "DELETE /auth/session (bearer)",
      ]);
      expect(deleteKey).toHaveBeenCalledWith(AGENT);
    });

    it("typed data 验签失败 ⇒ 不兑换会话，仍删临时 agent key", async () => {
      const deleteKey = vi.fn(() => Promise.resolve());
      const { deps, calls } = harness({
        signatures: threeSignatures,
        verifyTypedData: () => Promise.resolve(false),
        deleteKey,
      });

      const [result] = await runUserLoginSelfTest(deps, "pairedBatch");

      expect(result?.pass).toBe(false);
      expect(result?.detail).toMatch(/ApproveAgent 验签失败/);
      expect(calls).toEqual(["POST /auth/challenges"]);
      expect(deleteKey).toHaveBeenCalledWith(AGENT);
    });
  });

  it("取消确认：只报一次失败，不重签、不兑换", async () => {
    const canceled = Object.assign(new Error("user canceled"), {
      code: "ERR_VAULT_USER_CANCELED",
    });
    const { deps, calls, confirmAndSign } = harness({ signError: canceled });
    const [result] = await runUserLoginSelfTest(deps);
    expect(result).toMatchObject({ pass: false, detail: "ERR_VAULT_USER_CANCELED" });
    expect(confirmAndSign).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["POST /auth/challenges"]);
  });

  it("签名期间钱包变了：放弃旧编排，不兑换", async () => {
    const h = harness({ onSign: () => switchAccount(h.state) });
    const [result] = await runUserLoginSelfTest(h.deps);
    expect(result?.pass).toBe(false);
    expect(result?.detail).toContain("账户已切换");
    expect(h.calls).toEqual(["POST /auth/challenges"]);
  });

  it("兑换后钱包变了：不把结果显示成新钱包身份，已拿到的会话照样退出", async () => {
    const h = harness({ onSession: () => switchAccount(h.state) });
    const [result] = await runUserLoginSelfTest(h.deps);
    expect(result?.pass).toBe(false);
    expect(result?.detail).not.toContain(OTHER);
    expect(h.calls).toEqual([
      "POST /auth/challenges",
      "POST /auth/session",
      "DELETE /auth/session (bearer)",
    ]);
  });

  it("/me 地址与当前账户不符 ⇒ 失败（仍退出）", async () => {
    const { deps, calls } = harness({ meAddress: OTHER });
    const [result] = await runUserLoginSelfTest(deps);
    expect(result?.pass).toBe(false);
    expect(calls.at(-1)).toBe("DELETE /auth/session (bearer)");
  });
});
