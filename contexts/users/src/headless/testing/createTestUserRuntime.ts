/**
 * 测试用 Users runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/users")`，而是把它绑到 `userRuntimeSlot`，
 * 让**真 hook**（`useUserSession` / `useUserProfile` / `useUserFollowing` / `useUserBlock` / 写 mutation …）
 * 跑在假会话上。
 *
 * 会话 controller 是内存替身（不走登录 / token / 存储）：
 *   - `snapshot` 摆会话快照；给了 `profile` 而没摆身份时自动摆成「已登录、ready」（userId / 钱包取自 profile）；
 *   - `runtime.session.setSnapshot(patch)` 推新快照（订阅者同步收到，与真 controller 的 `useSyncExternalStore` 契约一致）；
 *   - 资料读写回 `profile`（Error = 读失败）；关注 / 屏蔽按 `following` / `blocked` 集合回；
 *   - 其余方法默认 resolve 空操作，`session` 里给替身即覆写（常配 `vi.fn()` 断言调用）。
 *
 * 真 hook 走 React Query：被测树须包 `QueryClientProvider`，资料首读在一个微任务后落地（`await act(...)`）。
 */
import { createElement, type ReactElement, type ReactNode } from "react";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import type {
  UserSessionController,
  UserSessionSnapshot,
} from "../../application/session/userSessionController";
import type {
  FollowDirection,
  FollowPage,
  PublicUserProfile,
  TraderRecommendationRow,
  TraderSearchRow,
  UserProfile,
} from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import type { PublicUserSource } from "../hooks/publicUserQuery";
import { createUserRuntime, type UserRuntime } from "../providers/userRuntime";
import { userRuntimeSlot } from "../providers/userRuntimeSlot";

export const TEST_USER_API_ORIGIN = "https://api.testnet.sigla.pro";
export const TEST_USER_WALLET_ADDRESS = "0x1111111111111111111111111111111111111111";

const IDLE: UserSessionSnapshot = {
  status: "idle",
  walletAddress: null,
  apiOrigin: null,
  userId: null,
  sessionPresent: false,
  signedOutReason: null,
  signOutNotice: "none",
  signingOut: false,
  error: null,
  loginAvailable: true,
  revision: 0,
  walletEpoch: 0,
};

/** 一份完整的本人资料摆设（字段同 `GET /me`）。 */
export function testUserProfile(overrides: Partial<UserProfile> = {}): UserProfile {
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
    walletAddress: TEST_USER_WALLET_ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
    ...overrides,
  };
}

/** 已登录、ready 的会话快照（身份默认取 `profile`）。 */
export function testReadyUserSnapshot(
  overrides: Partial<UserSessionSnapshot> = {},
  profile: UserProfile = testUserProfile(),
): UserSessionSnapshot {
  return {
    ...IDLE,
    status: "ready",
    apiOrigin: TEST_USER_API_ORIGIN,
    walletAddress: profile.walletAddress,
    userId: profile.userId,
    sessionPresent: true,
    revision: 1,
    walletEpoch: 1,
    ...overrides,
  };
}

export interface TestUserRuntimeOptions {
  /** 会话快照覆写；默认 idle 无会话（给了 `profile` 则默认 ready 已登录）。 */
  readonly snapshot?: Partial<UserSessionSnapshot>;
  /** 本人资料：`readProfile` / 写操作的回值；Error = 读失败。 */
  readonly profile?: UserProfile | Error;
  /** 已关注的 userId（`getFollowing` / `followUser` / `unfollowUser` 按它回并维护）。 */
  readonly following?: Iterable<string>;
  /** 已屏蔽的 userId（`getBlock` / `blockUser` / `unblockUser` 同理）。 */
  readonly blocked?: Iterable<string>;
  /** controller 方法替身（优先于默认实现）。 */
  readonly session?: Partial<UserSessionController>;
}

export interface TestUserSessionController extends UserSessionController {
  /** 推一份新快照（合并到当前快照上）并通知订阅者。 */
  setSnapshot(patch: Partial<UserSessionSnapshot>): void;
}

export interface TestUserRuntime extends UserRuntime {
  readonly session: TestUserSessionController;
}

export function createTestUserRuntime(options: TestUserRuntimeOptions = {}): TestUserRuntime {
  const profile = options.profile;
  let snapshot: UserSessionSnapshot =
    profile === undefined || profile instanceof Error
      ? { ...IDLE, ...options.snapshot }
      : testReadyUserSnapshot(options.snapshot, profile);
  const listeners = new Set<() => void>();
  const following = new Set(options.following ?? []);
  const blocked = new Set(options.blocked ?? []);
  const readProfile = (): Promise<UserProfile> =>
    profile === undefined
      ? Promise.reject(new UserApiError("unauthorized"))
      : profile instanceof Error
        ? Promise.reject(profile)
        : Promise.resolve(profile);
  const base: TestUserSessionController = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    setSnapshot(patch) {
      snapshot = { ...snapshot, ...patch };
      for (const listener of [...listeners]) listener();
    },
    bindWallet: () => undefined,
    login: () => Promise.resolve(),
    retrySession: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
    readProfile,
    readProfileForCheck: () =>
      readProfile().then((value) => ({ status: "read" as const, profile: value })),
    updateProfile: () => readProfile(),
    setAvatar: () => readProfile(),
    setUsername: () => readProfile(),
    checkUsernameAvailability: (username) => Promise.resolve({ username, available: true }),
    readAccessToken: () => Promise.resolve("test-access-token"),
    refreshAfterRejection: () => Promise.resolve(false),
    forgetWallet: () => Promise.resolve(),
    favoriteSyncApi: () => null,
    getFollowing: (userId) => Promise.resolve({ userId, isFollowing: following.has(userId) }),
    followUser(userId) {
      following.add(userId);
      return Promise.resolve({ userId, isFollowing: true });
    },
    unfollowUser(userId) {
      following.delete(userId);
      return Promise.resolve({ userId, isFollowing: false });
    },
    getBlock: (userId) => Promise.resolve({ userId, isBlocked: blocked.has(userId) }),
    blockUser(userId) {
      blocked.add(userId);
      return Promise.resolve({ userId, isBlocked: true });
    },
    unblockUser(userId) {
      blocked.delete(userId);
      return Promise.resolve({ userId, isBlocked: false });
    },
  };
  const session: TestUserSessionController = { ...base, ...options.session };
  return { ...createUserRuntime({ session }), session };
}

export interface TestPublicUserSourceOptions {
  /** 默认 `TEST_USER_API_ORIGIN`；`null` = 该环境没配 API origin（hook 抛 `unavailable`）。 */
  readonly apiOrigin?: string | null;
  /** userId → 公开主页（Error = 读失败；缺省 = `not-found`）。 */
  readonly profiles?: Readonly<Record<string, PublicUserProfile | Error>>;
  /** username → 公开主页（同上）。 */
  readonly usernames?: Readonly<Record<string, PublicUserProfile | Error>>;
  /** 小写地址 → 公开主页（缺省 = `null`，即该地址不是公开用户）。 */
  readonly addresses?: Readonly<Record<string, PublicUserProfile | Error | null>>;
  readonly follows?: (userId: string, direction: FollowDirection) => FollowPage;
  readonly traders?: (query: string) => readonly TraderSearchRow[];
  readonly recommendedTraders?: readonly TraderRecommendationRow[];
}

/** `usePublicUserProfile` / `usePublicUserByAddress` / `usePublicUserFollows` 等公开读的 source 摆设。 */
export function createTestPublicUserSource(
  options: TestPublicUserSourceOptions = {},
): PublicUserSource {
  const settle = <T>(value: T | Error | undefined, missing: () => T): Promise<T> =>
    value instanceof Error
      ? Promise.reject(value)
      : value === undefined
        ? // executor 里抛出即 reject（missing 抛的 UserApiError 原样成为拒因）
          new Promise<T>((resolve) => {
            resolve(missing());
          })
        : Promise.resolve(value);
  const notFound = (): never => {
    throw new UserApiError("not-found");
  };
  return {
    apiOrigin: options.apiOrigin === undefined ? TEST_USER_API_ORIGIN : options.apiOrigin,
    api: {
      forOrigin: () => ({
        getPublicProfile: (userId) => settle(options.profiles?.[userId], notFound),
        findPublicUser: (username) => settle(options.usernames?.[username], notFound),
        findPublicUserByAddress: (address) =>
          settle(options.addresses?.[address.toLowerCase()], () => null),
        listFollows: (userId, direction) =>
          Promise.resolve(options.follows?.(userId, direction) ?? { items: [], nextCursor: null }),
        searchTraders: (query) => Promise.resolve(options.traders?.(query) ?? []),
        listRecommendedTraders: () => Promise.resolve(options.recommendedTraders ?? []),
      }),
    },
  };
}

export interface TestUserRuntimeProviderProps {
  /** 不给 = `createTestUserRuntime()`（idle 无会话）。同一棵树重渲染时 runtime 不换（registry 只在挂载时建）。 */
  readonly runtime?: UserRuntime;
  readonly children?: ReactNode;
}

/** 只绑 `userRuntimeSlot` 的测试 Provider（叠在外层 registry 上，不覆盖其它 slot）。 */
export function TestUserRuntimeProvider({
  runtime,
  children,
}: TestUserRuntimeProviderProps): ReactElement {
  return createElement(
    RuntimeRegistryProvider,
    { create: () => [bindRuntime(userRuntimeSlot, runtime ?? createTestUserRuntime())] },
    children,
  );
}
