// 会话控制器测试的共享夹具：时间 / 地址 / token 常量、profile 与 api/store 替身、控制器装配。
// 只搬运原 userSessionController.test.ts 的表头，不扩面——用例按会话生命周期拆进 sibling 测试文件，
// 免得每份都复制一套长 fixture，也免得单文件越过 500 有效行上限。
import { expect, vi } from "vitest";

import type { UserProfile, UserSessionResult } from "../../../domain/user.types";
import type { UserSessionRecord } from "../../../domain/userSession";
import type { UserApi, UserLoginSigner, UserSessionStore } from "../../ports";
import { createUserSessionController } from "../userSessionController";

export const NOW = Date.parse("2026-10-24T08:00:00.000Z");
export const ORIGIN = "https://api.testnet.sigla.pro";
export const ADDRESS_A = "0x1111111111111111111111111111111111111111";
export const ADDRESS_B = "0x2222222222222222222222222222222222222222";
/** 登录签发的 access token（只在 controller 内存）。 */
export const TOKEN = "A".repeat(43);
/** 轮换出的 access token。 */
export const TOKEN_2 = "C".repeat(43);
/** 登录签发、存进安全存储的 refresh token。 */
export const REFRESH = "R".repeat(43);
/** 轮换出的 refresh token。 */
export const REFRESH_2 = "S".repeat(43);
export const HOUR = 3_600_000;
const SESSION_EXPIRES_AT = new Date(NOW + 30 * 86_400_000).toISOString();
const SIGNATURE: `0x${string}` = `0x${"a".repeat(130)}`;

/** 本机持久记录：只有 refresh token + 非 secret 元数据（ADR-0249）。 */
export const SESSION_A: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: REFRESH,
  sessionExpiresAt: SESSION_EXPIRES_AT,
  userId: "user-a",
  walletAddress: ADDRESS_A,
};

/** 一对会话凭据（登录 / 刷新响应），access 寿命 1 小时。 */
export function pairOf(
  accessToken: string,
  refreshToken: string,
  issuedAt: number = NOW,
): UserSessionResult {
  return {
    accessToken,
    accessTokenExpiresAt: new Date(issuedAt + HOUR).toISOString(),
    refreshToken,
    sessionExpiresAt: SESSION_EXPIRES_AT,
    user: profileOf(),
  };
}

export function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-a",
    username: "alice",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress: ADDRESS_A,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
    ...overrides,
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function apiOf(overrides: Partial<UserApi> = {}): UserApi {
  return {
    createLoginChallenge: vi.fn(() =>
      Promise.resolve({
        challengeId: "challenge-1",
        requestId: "request-1",
        message: "sign this",
        expiresAt: new Date(NOW + 300_000).toISOString(),
      }),
    ),
    createSession: vi.fn((): Promise<UserSessionResult> => Promise.resolve(pairOf(TOKEN, REFRESH))),
    refreshSession: vi.fn((): Promise<UserSessionResult> =>
      Promise.resolve(pairOf(TOKEN_2, REFRESH_2)),
    ),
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
    getOwnProfile: vi.fn(() => Promise.resolve(profileOf())),
    updateOwnProfile: vi.fn(() => Promise.resolve(profileOf({ displayName: "Alice" }))),
    uploadOwnAvatar: vi.fn(() => Promise.resolve(profileOf())),
    removeOwnAvatar: vi.fn(() => Promise.resolve(profileOf())),
    setOwnUsername: vi.fn(() => Promise.resolve(profileOf({ username: "alice2" }))),
    checkUsernameAvailability: vi.fn(() =>
      Promise.resolve({ username: "alice2", available: true }),
    ),
    revokeSession: vi.fn(() => Promise.resolve(undefined)),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
    ...overrides,
  };
}

export function storeOf(overrides: Partial<UserSessionStore> = {}): UserSessionStore {
  return {
    read: vi.fn(() => Promise.resolve(null)),
    write: vi.fn(() => Promise.resolve(undefined)),
    removeIfTokenMatches: vi.fn(() => Promise.resolve(true)),
    removeAllForWallet: vi.fn(() => Promise.resolve([])),
    ...overrides,
  };
}

export function setup(
  options: {
    signer?: UserLoginSigner | null;
    api?: UserApi;
    store?: UserSessionStore;
    resolveApiOrigin?: () => string | null;
    refreshLock?: <T>(key: string, task: () => Promise<T>) => Promise<T>;
    onSessionCleared?: (identity: {
      readonly apiOrigin: string;
      readonly walletAddress: string;
      readonly userId: string;
    }) => void;
  } = {},
) {
  let clock = NOW;
  // 默认刷新按 controller 此刻的时钟签发（推进时钟后换出的 access 仍是新鲜的 1 小时）。
  const api =
    options.api ??
    apiOf({ refreshSession: vi.fn(() => Promise.resolve(pairOf(TOKEN_2, REFRESH_2, clock))) });
  const apiForOrigin = vi.fn(() => api);
  const store = options.store ?? storeOf();
  const signerMock = {
    signLoginMessage: vi.fn<UserLoginSigner["signLoginMessage"]>(() => Promise.resolve(SIGNATURE)),
  };
  const signer: UserLoginSigner =
    options.signer === null ? signerMock : (options.signer ?? signerMock);
  let origin = options.resolveApiOrigin ?? (() => ORIGIN);
  const controller = createUserSessionController({
    apiForOrigin,
    store,
    signer: options.signer === null ? null : signer,
    resolveApiOrigin: () => origin(),
    now: () => clock,
    ...(options.refreshLock === undefined ? {} : { refreshLock: options.refreshLock }),
    ...(options.onSessionCleared === undefined
      ? {}
      : { onSessionCleared: options.onSessionCleared }),
  });
  return {
    api,
    apiForOrigin,
    store,
    signer,
    controller,
    setOrigin(next: string | null) {
      origin = () => next;
    },
    /** 推进 controller 看到的时钟（access token 寿命边界用）。 */
    advance(ms: number) {
      clock += ms;
    },
  };
}

export async function waitStatus(
  controller: ReturnType<typeof setup>["controller"],
  status: string,
) {
  await vi.waitFor(() => expect(controller.snapshot().status).toBe(status));
}
