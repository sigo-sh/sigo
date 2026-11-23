import { describe, expect, it, vi } from "vitest";

import type { UserProfile, UserSessionResult } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import type { UserSessionRecord, UserSessionTarget } from "../../domain/userSession";
import { UserSessionOperationError } from "../../domain/userSessionError";
import type { UserApi, UserLoginSigner, UserSessionStore } from "../ports";
import {
  checkUsernameAvailabilityForSession,
  clearUserWalletSessions,
  exchangeUserSession,
  logoutUserSession,
  readOwnUserProfile,
  restoreUserSession,
  revokeSessionsInBackground,
  setOwnUsernameForSession,
  updateOwnProfileForSession,
} from "./userSession";

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ORIGIN_MAINNET = "https://api.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const OTHER_ADDRESS = "0x2222222222222222222222222222222222222222";
const TOKEN = "A".repeat(43);
const OTHER_TOKEN = "B".repeat(43);
const REFRESH = "R".repeat(43);
const NEXT_TOKEN = "C".repeat(43);
const TARGET: UserSessionTarget = { apiOrigin: ORIGIN, walletAddress: ADDRESS };

const SESSION: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: REFRESH,
  sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
  userId: "user-1",
  walletAddress: ADDRESS,
};

function pairOf(accessToken: string, user: UserProfile = profileOf()): UserSessionResult {
  return {
    accessToken,
    accessTokenExpiresAt: new Date(NOW + 3_600_000).toISOString(),
    refreshToken: REFRESH,
    sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
    user,
  };
}

function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-1",
    username: "alice",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress: ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
    ...overrides,
  };
}

function apiOf(overrides: Partial<UserApi> = {}): UserApi {
  return {
    createLoginChallenge: vi.fn(async () => ({
      challengeId: "challenge-1",
      requestId: "request-1",
      message: "sign this",
      expiresAt: new Date(NOW + 300_000).toISOString(),
    })),
    createSession: vi.fn(async (): Promise<UserSessionResult> => pairOf(TOKEN)),
    refreshSession: vi.fn(async (): Promise<UserSessionResult> => pairOf(NEXT_TOKEN)),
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
    getOwnProfile: vi.fn(async () => profileOf()),
    updateOwnProfile: vi.fn(async () => profileOf()),
    uploadOwnAvatar: vi.fn(async () => profileOf()),
    removeOwnAvatar: vi.fn(async () => profileOf()),
    setOwnUsername: vi.fn(async () => profileOf()),
    checkUsernameAvailability: vi.fn(async () => ({ username: "alice", available: true })),
    revokeSession: vi.fn(async () => undefined),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
    ...overrides,
  };
}

function storeOf(overrides: Partial<UserSessionStore> = {}): UserSessionStore {
  return {
    read: vi.fn(async () => null),
    write: vi.fn(async () => undefined),
    removeIfTokenMatches: vi.fn(async () => true),
    removeAllForWallet: vi.fn(async () => []),
    ...overrides,
  };
}

function signerOf() {
  return {
    signLoginMessage: vi.fn<UserLoginSigner["signLoginMessage"]>(
      async () => `0x${"a".repeat(130)}`,
    ),
  };
}

describe("restoreUserSession", () => {
  it("没有记录 ⇒ absent", async () => {
    await expect(
      restoreUserSession({ apiForOrigin: () => apiOf(), store: storeOf() }, TARGET, NOW),
    ).resolves.toEqual({ kind: "absent" });
  });

  it("明确过期 ⇒ 条件删除自己读到的那条 token，并带回该记录供按身份清缓存", async () => {
    const expired = { ...SESSION, sessionExpiresAt: new Date(NOW - 1).toISOString() };
    const store = storeOf({ read: async () => expired });
    await expect(
      restoreUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, NOW),
    ).resolves.toEqual({ kind: "expired", session: expired });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET, REFRESH);
  });

  it("读回记录的 origin 与目标不符 ⇒ 不交给调用方，条件删除后按 absent（应用层兜底）", async () => {
    const foreign = { ...SESSION, apiOrigin: ORIGIN_MAINNET };
    const store = storeOf({ read: async () => foreign });
    await expect(
      restoreUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, NOW),
    ).resolves.toEqual({ kind: "absent" });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET, REFRESH);
  });

  it("读回记录的地址与目标不符 ⇒ 不交给调用方，条件删除后按 absent", async () => {
    const foreign = { ...SESSION, walletAddress: OTHER_ADDRESS };
    const store = storeOf({ read: async () => foreign });
    await expect(
      restoreUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, NOW),
    ).resolves.toEqual({ kind: "absent" });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET, REFRESH);
  });

  it("有效记录原样返回", async () => {
    await expect(
      restoreUserSession(
        { apiForOrigin: () => apiOf(), store: storeOf({ read: async () => SESSION }) },
        TARGET,
        NOW,
      ),
    ).resolves.toEqual({ kind: "ready", session: SESSION });
  });

  it("安全存储读失败 ⇒ storage 错误，不当作未登录", async () => {
    const store = storeOf({
      read: async () => {
        throw new Error("keychain locked");
      },
    });
    await expect(
      restoreUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, NOW),
    ).rejects.toMatchObject({ code: "storage" });
  });
});

describe("loginUserSession", () => {
  it("挑战 → 原生签名（challengeId/requestId 原样传递）→ 兑换 → 落本机", async () => {
    const api = apiOf();
    const store = storeOf();
    const signer = signerOf();
    const session = await exchangeUserSession(
      { apiForOrigin: () => api, store },
      TARGET,
      signer,
      NOW,
      () => true,
    );

    expect(api.createLoginChallenge).toHaveBeenCalledWith(ADDRESS);
    expect(signer.signLoginMessage).toHaveBeenCalledWith({
      walletAddress: ADDRESS,
      challengeId: "challenge-1",
      requestId: "request-1",
      message: "sign this",
    });
    expect(api.createSession).toHaveBeenCalledWith("challenge-1", `0x${"a".repeat(130)}`);
    // 持久记录只有 refresh token；access token 单独交付（只进 controller 内存）。
    expect(session.record).toEqual(SESSION);
    expect(session.access).toEqual({ token: TOKEN, expiresAtMs: NOW + 3_600_000 });
    expect(store.write).not.toHaveBeenCalled();
  });

  it("挑战返回时身份已变 ⇒ 不弹原生确认", async () => {
    const signer = signerOf();
    const store = storeOf();
    await expect(
      exchangeUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, signer, NOW, () => false),
    ).rejects.toMatchObject({ code: "superseded" });
    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });

  it("签名失败 / 取消 ⇒ signer 错误，不兑换", async () => {
    const api = apiOf();
    const rejecting: UserLoginSigner = {
      signLoginMessage: async () => {
        throw new Error("cancelled");
      },
    };
    await expect(
      exchangeUserSession(
        { apiForOrigin: () => api, store: storeOf() },
        TARGET,
        rejecting,
        NOW,
        () => true,
      ),
    ).rejects.toMatchObject({ code: "signer" });
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("签名器认出的用户取消 ⇒ cancelled（与真实故障分开），不兑换", async () => {
    const api = apiOf();
    const cancellation = new Error("user canceled");
    const rejecting: UserLoginSigner = {
      signLoginMessage: async () => {
        throw cancellation;
      },
      isCancellation: (error) => error === cancellation,
    };
    await expect(
      exchangeUserSession(
        { apiForOrigin: () => api, store: storeOf() },
        TARGET,
        rejecting,
        NOW,
        () => true,
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("签名返回时身份已变 ⇒ 不再兑换", async () => {
    const api = apiOf();
    let calls = 0;
    await expect(
      exchangeUserSession(
        { apiForOrigin: () => api, store: storeOf() },
        TARGET,
        signerOf(),
        NOW,
        () => {
          calls += 1;
          return calls === 1;
        },
      ),
    ).rejects.toMatchObject({ code: "superseded" });
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("兑换后才发现身份已变 ⇒ 凭据后台撤销、立即结束旧操作", async () => {
    const api = apiOf();
    const store = storeOf();
    const signer = signerOf();
    let calls = 0;
    await expect(
      exchangeUserSession({ apiForOrigin: () => api, store }, TARGET, signer, NOW, () => {
        calls += 1;
        return calls <= 2;
      }),
    ).rejects.toMatchObject({ code: "superseded" });
    expect(api.revokeSession).toHaveBeenCalledWith(TOKEN);
  });

  it("请求走会话所属 origin", async () => {
    const api = apiOf();
    const apiForOrigin = vi.fn(() => api);
    await exchangeUserSession(
      { apiForOrigin, store: storeOf() },
      TARGET,
      signerOf(),
      NOW,
      () => true,
    );
    expect(apiForOrigin).toHaveBeenCalledWith(ORIGIN);
  });

  it("响应地址与发起账户不符 ⇒ malformed，不落盘", async () => {
    const api = apiOf({
      createSession: async () => pairOf(TOKEN, profileOf({ walletAddress: OTHER_ADDRESS })),
    });
    const store = storeOf();
    await expect(
      exchangeUserSession({ apiForOrigin: () => api, store }, TARGET, signerOf(), NOW, () => true),
    ).rejects.toMatchObject({ kind: "malformed" });
    expect(store.write).not.toHaveBeenCalled();
  });
});

describe("readOwnUserProfile", () => {
  it("本人响应地址 / userId 不匹配 ⇒ identity-mismatch", async () => {
    const api = apiOf({ getOwnProfile: async () => profileOf({ walletAddress: OTHER_ADDRESS }) });
    await expect(
      readOwnUserProfile({ apiForOrigin: () => api, store: storeOf() }, SESSION, TOKEN),
    ).rejects.toMatchObject({ code: "identity-mismatch" });
  });
});

describe("logoutUserSession", () => {
  it("本机清理失败 ⇒ local-failed；不检查远端（退出流程里远端由调用方后台发起）", async () => {
    const store = storeOf({
      removeIfTokenMatches: async () => {
        throw new Error("keychain locked");
      },
    });
    await expect(
      logoutUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, SESSION),
    ).resolves.toEqual({ kind: "local-failed" });
  });

  it("本机条件删除成功 ⇒ signed-out，立即返回", async () => {
    const store = storeOf();
    await expect(
      logoutUserSession({ apiForOrigin: () => apiOf(), store }, TARGET, SESSION),
    ).resolves.toEqual({ kind: "signed-out" });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET, REFRESH);
  });
});

describe("钱包清理与后台撤销", () => {
  it("清本机返回记录；后台撤销逐条按记录的 origin 路由（refresh 记录先换出 access 再撤销）", async () => {
    const testnet = apiOf();
    const mainnet = apiOf();
    const records: UserSessionRecord[] = [
      SESSION,
      { ...SESSION, apiOrigin: ORIGIN_MAINNET, refreshToken: OTHER_TOKEN },
    ];
    const store = storeOf({ removeAllForWallet: async () => records });
    const apiForOrigin = vi.fn((origin: string) => (origin === ORIGIN ? testnet : mainnet));

    expect(await clearUserWalletSessions({ apiForOrigin, store }, ADDRESS.toUpperCase())).toEqual(
      records,
    );
    revokeSessionsInBackground({ apiForOrigin, store }, records, NOW);
    await vi.waitFor(() => {
      expect(testnet.refreshSession).toHaveBeenCalledWith(REFRESH);
      expect(mainnet.refreshSession).toHaveBeenCalledWith(OTHER_TOKEN);
      expect(testnet.revokeSession).toHaveBeenCalledWith(NEXT_TOKEN);
      expect(mainnet.revokeSession).toHaveBeenCalledWith(NEXT_TOKEN);
    });
  });

  it("本机删除失败 ⇒ storage 错误", async () => {
    const store = storeOf({
      removeAllForWallet: async () => {
        throw new Error("keychain locked");
      },
    });
    await expect(
      clearUserWalletSessions({ apiForOrigin: () => apiOf(), store }, ADDRESS),
    ).rejects.toBeInstanceOf(UserSessionOperationError);
  });
});

describe("身份作用域写与查询", () => {
  it("响应回来时身份已换 ⇒ superseded", async () => {
    await expect(
      updateOwnProfileForSession(
        { apiForOrigin: () => apiOf(), store: storeOf() },
        SESSION,
        TOKEN,
        { displayName: "Alice" },
        () => false,
      ),
    ).rejects.toMatchObject({ code: "superseded" });
  });

  it("成功时返回本人资料", async () => {
    await expect(
      updateOwnProfileForSession(
        { apiForOrigin: () => apiOf(), store: storeOf() },
        SESSION,
        TOKEN,
        { displayName: "Bob" },
        () => true,
      ),
    ).resolves.toMatchObject({ userId: "user-1", walletAddress: ADDRESS });
  });

  it("改名返回经身份核验的资料；占用查询原样解码", async () => {
    const api = apiOf({
      setOwnUsername: async () => profileOf({ username: "alice2" }),
      checkUsernameAvailability: async () => ({ username: "alice2", available: false }),
    });
    const deps = { apiForOrigin: () => api, store: storeOf() };
    await expect(
      setOwnUsernameForSession(deps, SESSION, TOKEN, "alice2", () => true),
    ).resolves.toMatchObject({ username: "alice2" });
    await expect(
      checkUsernameAvailabilityForSession(deps, SESSION, TOKEN, "alice2", () => true),
    ).resolves.toEqual({ username: "alice2", available: false });
  });
});

void UserApiError;
