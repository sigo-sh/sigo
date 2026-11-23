// `userSessionScope` 两个测试文件共用的夹具与取值器——身份隔离主文件与登录/退出生命周期用例共用一处。
//
// 为什么不在两个测试文件各写一份：`session → controller → QueryClient → Provider` 的接线（默认会话、
// 挂载顺序、真实 controller）是被测行为的前提，不是某个文件的知识。拆文件只为把每个文件压在
// `max-lines` 硬上限内，夹具本身只此一份。
//
// 这里的 `captured` / `ScopeProbe` 刻意留在各测试文件内：Fast Refresh 规则不允许一个文件既导出
// 组件又导出工具函数，且投影字段随文件关心的 hook 而定。
import { act, createElement, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { expect, vi } from "vitest";

import {
  UserRuntimeProvider,
  type ProfileUpdate,
  type useCheckUsernameAvailability,
  type UserApi,
  type UserProfile,
  type UserSessionRecord,
  type UserSessionStore,
  type useSetUsernameMutation,
  type useUpdateUserProfileMutation,
  type useUserProfile,
  type useUserSessionActions,
} from "@sigla/users";
import { createUserSessionController } from "@sigla/users/shell";

import { echoRefreshSession } from "./echoRefreshSession";

export const NOW = Date.parse("2026-10-24T08:00:00.000Z");
export const ORIGIN = "https://api.testnet.sigla.pro";
export const ADDRESS_A = "0x1111111111111111111111111111111111111111";
export const ADDRESS_B = "0x2222222222222222222222222222222222222222";
export const TOKEN_A = "A".repeat(43);
export const TOKEN_B = "B".repeat(43);

export interface ScopeCapture {
  read: ReturnType<typeof useUserProfile> | null;
  actions: ReturnType<typeof useUserSessionActions> | null;
  update: ReturnType<typeof useUpdateUserProfileMutation> | null;
  setUsername: ReturnType<typeof useSetUsernameMutation> | null;
  check: ReturnType<typeof useCheckUsernameAvailability> | null;
}

export function emptyCapture(): ScopeCapture {
  return { read: null, actions: null, update: null, setUsername: null, check: null };
}

export function sessionOf(address: string, userId: string, token: string): UserSessionRecord {
  return {
    apiOrigin: ORIGIN,
    refreshToken: token,
    sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
    userId,
    walletAddress: address,
  };
}

export function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-a",
    username: "alice",
    displayName: "Alice",
    avatar: { kind: "preset", id: "default" } as const,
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

export function apiOf(): UserApi {
  return {
    createLoginChallenge: vi.fn(() =>
      Promise.resolve({
        challengeId: "challenge-1",
        message: "Sigla sign-in",
        expiresAt: new Date(NOW + 300_000).toISOString(),
      }),
    ),
    createSession: vi.fn(() =>
      Promise.resolve({
        accessToken: TOKEN_A,
        accessTokenExpiresAt: new Date(NOW + 3_600_000).toISOString(),
        refreshToken: TOKEN_A,
        sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
        user: profileOf(),
      }),
    ),
    refreshSession: echoRefreshSession(
      sessionOf(ADDRESS_A, "user-a", TOKEN_A),
      sessionOf(ADDRESS_B, "user-b", TOKEN_B),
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
    getOwnProfile: vi.fn((token: string) =>
      Promise.resolve(
        token === TOKEN_B
          ? profileOf({ userId: "user-b", walletAddress: ADDRESS_B, username: "bob" })
          : profileOf(),
      ),
    ),
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    updateOwnProfile: vi.fn((token: string, update: ProfileUpdate) =>
      Promise.resolve(
        profileOf({
          ...(token === TOKEN_B
            ? { userId: "user-b", walletAddress: ADDRESS_B, username: "bob" }
            : {}),
          displayName: update.displayName === undefined ? "Alice" : update.displayName,
        }),
      ),
    ),
    setOwnUsername: vi.fn((token: string, username: string) =>
      Promise.resolve(
        profileOf({
          ...(token === TOKEN_B ? { userId: "user-b", walletAddress: ADDRESS_B } : {}),
          username,
        }),
      ),
    ),
    checkUsernameAvailability: vi.fn((_token: string, username: string) =>
      Promise.resolve({ username, available: true }),
    ),
    revokeSession: vi.fn(() => Promise.resolve()),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
  };
}

export function storeOf(): UserSessionStore {
  return {
    read: (target) =>
      Promise.resolve(
        target.walletAddress === ADDRESS_B
          ? sessionOf(ADDRESS_B, "user-b", TOKEN_B)
          : sessionOf(ADDRESS_A, "user-a", TOKEN_A),
      ),
    write: vi.fn(() => Promise.resolve()),
    removeIfTokenMatches: vi.fn(() => Promise.resolve(true)),
    removeAllForWallet: vi.fn(() => Promise.resolve([])),
  };
}

export function controllerOf(
  api: UserApi,
  store = storeOf(),
  signer: null | {
    signLoginMessage: (input: {
      readonly walletAddress: string;
      readonly challengeId: string;
      readonly message: string;
    }) => Promise<`0x${string}`>;
  } = null,
) {
  return createUserSessionController({
    apiForOrigin: () => api,
    store,
    signer,
    resolveApiOrigin: () => ORIGIN,
    now: () => NOW,
  });
}

export async function mount(
  controller: ReturnType<typeof controllerOf>,
  probe: ReactElement,
  capture: ScopeCapture,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => {
    renderer.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(UserRuntimeProvider, { deps: { session: controller } }, probe),
      ),
    );
  });
  await vi.waitFor(() => expect(capture.read).not.toBeNull());
  return { renderer, client: queryClient };
}

export function textOf(container: TestInstance): string {
  const node = container.queryAll((element) => element.type === "Text")[0];
  return String(node?.props.children ?? "");
}

export async function rejectionOf(promise: Promise<unknown> | undefined): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected rejection");
}
