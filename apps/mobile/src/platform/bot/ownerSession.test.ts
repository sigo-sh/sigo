// Bot 侧单会话集成（SIGLA-1631）：真 controller + 真安全存储适配器（内存驱动），只有 API / 原生签名是假件。
// 覆盖：Bot 与资料共用同一条恢复 / 登录；旧 401 / 旧身份不能清掉新会话；凭据只现读、元数据不含 token。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { readOwnerAccessToken, withOwnerSession } from "@sigla/bot/shell";
import { type UserSessionResult } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";

import { settleRejectedUserSession, userSessionMetadataOf } from "../users/userSessionAccess";
import { mobileBotRuntime } from "./mobileBotRuntime";

vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000000" }));
// 本地副本的真实接线（kv-store / Keychain / AES）不在本测范围
vi.mock("./mobileThreadReplica", () => {
  const store = { threadReplica: null, dmReplica: null, homeSnapshot: null };
  return { createMobileBotStore: () => store, mobileEncryptedStore: store };
});

const h = vi.hoisted(() => ({
  items: new Map<string, string>(),
  platform: "ios" as "ios" | "android",
  challenges: 0,
  signed: 0,
  cancelNext: false,
  failNext: false,
  revoked: [] as string[],
  tokenSeq: 0,
  challengeWallet: "0x1111111111111111111111111111111111111111",
  writeGate: null as Promise<void> | null,
  origin: "https://api.testnet.sigla.pro",
  botOrigin: "https://bot.test",
  /** 每条签发出的 token 属于谁（refresh 替身据此回填 user）。 */
  owners: new Map<string, { userId: string; walletAddress: string }>(),
  /** 服务端已结束会话：refresh 也被拒。 */
  refreshRejected: false,
}));

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const WALLET_A = "0x1111111111111111111111111111111111111111";
const WALLET_B = "0x2222222222222222222222222222222222222222";
const USER_A = "f8b15865-0000-4000-8000-000000000001";
const USER_B = "f8b15865-0000-4000-8000-000000000002";
const SIGNATURE = `0x${"ab".repeat(65)}`;

function tokenOf(seq: number): string {
  return `${"A".repeat(42)}${String.fromCharCode(65 + (seq % 26))}`;
}

function profileOf(userId: string, walletAddress: string) {
  return {
    userId,
    username: null,
    displayName: null,
    avatar: { kind: "preset", id: "default" } as const,
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
  };
}

vi.mock("../api/siglaOrigins", () => ({
  siglaBotOrigin: () => h.botOrigin,
  siglaExecutionOrigin: () => "https://execution.test",
}));

vi.mock("../users/userSessionSecureStore", async () => {
  const { createSecureUserSessionStore } = await import("../users/userSessionStore");
  return {
    userSessionSecureStore: createSecureUserSessionStore(
      {
        readItem: async (key) => h.items.get(key) ?? null,
        writeItem: async (key, value) => {
          await h.writeGate;
          h.items.set(key, value);
        },
        deleteItem: async (key) => {
          h.items.delete(key);
        },
      },
      [h.origin],
    ),
  };
});

vi.mock("../users/mobileUserSession", async () => {
  const { createUserSessionController } = await import("@sigla/users/shell");
  const { userSessionSecureStore } = await import("../users/userSessionSecureStore");

  const api = {
    createLoginChallenge: async (walletAddress: string) => {
      h.challenges += 1;
      h.challengeWallet = walletAddress;
      return {
        challengeId: `challenge-${h.challenges}`,
        message: "sign this",
        expiresAt: new Date(NOW + 300_000).toISOString(),
      };
    },
    createSession: async (): Promise<UserSessionResult> => {
      h.tokenSeq += 1;
      const walletAddress = h.challengeWallet;
      const token = tokenOf(h.tokenSeq);
      const userId = walletAddress === WALLET_A ? USER_A : USER_B;
      h.owners.set(token, { userId, walletAddress });
      // 替身让 access 与 refresh 同值，「存储里的 token = 请求里的 token」的既有断言照旧成立。
      return {
        accessToken: token,
        accessTokenExpiresAt: new Date(NOW + 3_600_000).toISOString(),
        refreshToken: token,
        sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
        user: profileOf(userId, walletAddress),
      };
    },
    refreshSession: async (refreshToken: string): Promise<UserSessionResult> => {
      const owner = h.owners.get(refreshToken);
      if (owner === undefined || h.refreshRejected)
        throw new UserApiError("unauthorized", { status: 401 });
      return {
        accessToken: refreshToken,
        accessTokenExpiresAt: new Date(NOW + 3_600_000).toISOString(),
        refreshToken,
        sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
        user: profileOf(owner.userId, owner.walletAddress),
      };
    },
    getFollowing: vi.fn(),
    followUser: vi.fn(),
    unfollowUser: vi.fn(),
    getBlock: vi.fn(),
    blockUser: vi.fn(),
    unblockUser: vi.fn(),
    getPublicProfile: vi.fn(),
    findPublicUser: vi.fn(),
    findPublicUserByAddress: vi.fn(),
    searchTraders: vi.fn(),
    listRecommendedTraders: vi.fn(),
    listFollows: vi.fn(),
    getOwnProfile: async (accessToken: string) => {
      const record = await userSessionSecureStore.read({
        apiOrigin: h.origin,
        walletAddress: WALLET_A,
      });
      if (record === null || record.refreshToken !== accessToken) throw new Error("unauthorized");
      return profileOf(record.userId, record.walletAddress);
    },
    updateOwnProfile: async () => profileOf(USER_A, WALLET_A),
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    setOwnUsername: async () => profileOf(USER_A, WALLET_A),
    checkUsernameAvailability: async () => ({ username: "alice", available: true }),
    revokeSession: async (accessToken: string) => {
      h.revoked.push(accessToken);
    },
    readFavorites: () => Promise.reject(new Error("not used")),
    syncFavorites: () => Promise.reject(new Error("not used")),
  };

  const signer = {
    signLoginMessage: async () => {
      h.signed += 1;
      if (h.cancelNext) {
        const canceled = new Error("user canceled");
        canceled.name = "Cancel";
        h.cancelNext = false;
        throw canceled;
      }
      if (h.failNext) {
        h.failNext = false;
        throw new Error("biometry locked");
      }
      return SIGNATURE as `0x${string}`;
    },
    isCancellation: (error: unknown) => error instanceof Error && error.name === "Cancel",
  };

  return {
    mobileUserSession: createUserSessionController({
      apiForOrigin: () => api,
      store: userSessionSecureStore,
      signer,
      resolveApiOrigin: () => h.origin,
      now: () => NOW,
    }),
  };
});

const { mobileUserSession } = await import("../users/mobileUserSession");
const { userSessionSecureStore } = await import("../users/userSessionSecureStore");

async function waitStatus(status: string): Promise<void> {
  await vi.waitFor(() => expect(mobileUserSession.snapshot().status).toBe(status));
}

async function bindAndWait(address: string | null, status = "signed-out"): Promise<void> {
  mobileUserSession.bindWallet(address);
  await waitStatus(status);
}

async function storedToken(): Promise<string | null> {
  const record = await userSessionSecureStore.read({
    apiOrigin: h.origin,
    walletAddress: WALLET_A,
  });
  return record?.refreshToken ?? null;
}

beforeEach(async () => {
  h.items.clear();
  h.challenges = 0;
  h.signed = 0;
  h.cancelNext = false;
  h.failNext = false;
  h.revoked = [];
  h.tokenSeq = 0;
  h.writeGate = null;
  h.refreshRejected = false;
  mobileUserSession.bindWallet(null);
  await waitStatus("idle");
});

describe("Bot 与资料共用同一条用户会话（SIGLA-1631）", () => {
  it("同一 controller 一次登录：之后重启恢复读同一条 token；Bot 元数据不含 accessToken", async () => {
    await bindAndWait(WALLET_A);
    await mobileUserSession.login();
    await waitStatus("ready");
    expect(h.challenges).toBe(1);

    const metadata = userSessionMetadataOf(mobileUserSession.snapshot());
    expect(metadata).toMatchObject({ walletAddress: WALLET_A, userId: USER_A });
    expect(Object.keys(metadata ?? {})).not.toContain("accessToken");
    const token = await readOwnerAccessToken(mobileBotRuntime, metadata!);
    expect(token).toBe(tokenOf(1));

    // 冷启恢复：解绑再绑同一钱包，读安全存储即 ready（Bot 与资料同一条恢复路径，不重新签名）。
    mobileUserSession.bindWallet(null);
    await waitStatus("idle");
    await bindAndWait(WALLET_A, "ready");
    expect(
      await readOwnerAccessToken(
        mobileBotRuntime,
        userSessionMetadataOf(mobileUserSession.snapshot())!,
      ),
    ).toBe(token);
    expect(h.challenges).toBe(1);
    expect(h.signed).toBe(1);
  });

  it("已登录时再点登录 ⇒ 不弹第二次原生确认（单登录权威）", async () => {
    await bindAndWait(WALLET_A);
    await mobileUserSession.login();
    await waitStatus("ready");

    await mobileUserSession.login();

    expect(h.challenges).toBe(1);
    expect(h.signed).toBe(1);
    expect(mobileUserSession.snapshot().status).toBe("ready");
  });

  it("401 但 refresh 成功 ⇒ 会话保留（ADR-0249：先刷新一次）", async () => {
    await bindAndWait(WALLET_A);
    await mobileUserSession.login();
    await waitStatus("ready");
    const metadata = userSessionMetadataOf(mobileUserSession.snapshot())!;

    await expect(
      withOwnerSession(mobileBotRuntime, metadata, {
        run: async () => {
          throw new Error("401");
        },
        error: () => new Error("session_invalid"),
        isSessionInvalid: () => true,
      }),
    ).rejects.toThrow("401");

    expect(mobileUserSession.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
    expect(await storedToken()).not.toBeNull();
  });

  it("真实 401 且 refresh 也被拒 ⇒ 结束当前会话并删该条凭据", async () => {
    await bindAndWait(WALLET_A);
    await mobileUserSession.login();
    await waitStatus("ready");
    const metadata = userSessionMetadataOf(mobileUserSession.snapshot())!;
    h.refreshRejected = true;

    await expect(
      withOwnerSession(mobileBotRuntime, metadata, {
        run: async () => {
          throw new Error("401");
        },
        error: () => new Error("session_invalid"),
        isSessionInvalid: () => true,
      }),
    ).rejects.toThrow("401");

    await waitStatus("signed-out");
    expect(await storedToken()).toBeNull();
  });

  it("旧闭包（A→B→A 同一钱包的新 revision）⇒ 不发请求、不读新 token、不清新会话", async () => {
    await bindAndWait(WALLET_A);
    await mobileUserSession.login();
    await waitStatus("ready");
    const oldMetadata = userSessionMetadataOf(mobileUserSession.snapshot())!;

    await mobileUserSession.signOut();
    await waitStatus("signed-out");
    await bindAndWait(WALLET_B);
    await bindAndWait(WALLET_A);
    await mobileUserSession.login();
    await waitStatus("ready");
    const newToken = await storedToken();
    expect(newToken).toBe(tokenOf(2));

    let ran = false;
    await expect(
      withOwnerSession(mobileBotRuntime, oldMetadata, {
        run: async () => {
          ran = true;
          throw new Error("401");
        },
        error: (kind) => new Error(kind),
        isSessionInvalid: () => true,
      }),
    ).rejects.toThrow("superseded");
    expect(ran).toBe(false);
    await expect(readOwnerAccessToken(mobileBotRuntime, oldMetadata)).resolves.toBeNull();

    // 新会话仍在：内存 ready + 存储仍是新 token（旧请求只作废自己）。
    expect(mobileUserSession.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
    expect(await storedToken()).toBe(newToken);
    await expect(settleRejectedUserSession(oldMetadata)).resolves.toBe("stale");
  });

  it("取消 / 真实签名失败的区分由 controller 承载（取消不投影为错误）", async () => {
    await bindAndWait(WALLET_A);

    h.cancelNext = true;
    await mobileUserSession.login();
    expect(mobileUserSession.snapshot()).toMatchObject({ status: "signed-out", error: null });

    h.failNext = true;
    await mobileUserSession.login();
    expect(mobileUserSession.snapshot()).toMatchObject({ status: "signed-out", error: "signer" });
  });
});
