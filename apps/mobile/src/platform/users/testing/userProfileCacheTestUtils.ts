// `userProfileCache` 测试共用的夹具与取值器——缓存生命周期主文件与过期清理用例共用一处。
//
// 为什么不在两个测试文件各写一份：`session → controller → QueryClient` 的接线（默认会话、
// `onSessionCleared` 精确清 key、挂载顺序）是被测行为的前提，不是某个文件的知识。拆文件只为把
// 每个文件压在 `max-lines` 硬上限内，夹具本身只此一份。
//
// 这里的读取投影（`ProfileProbe`）刻意留在各测试文件内：Fast Refresh 规则不允许一个文件既导出
// 组件又导出工具函数，为 8 行投影再开一个文件不值。
import { act, createElement } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { vi } from "vitest";

import {
  UserRuntimeProvider,
  type UserApi,
  type UserProfile,
  type UserSessionRecord,
  type UserSessionStore,
} from "@sigla/users";
import { createUserSessionController, userProfileQueryKey } from "@sigla/users/shell";

import { echoRefreshSession } from "./echoRefreshSession";

export const NOW = Date.parse("2026-10-24T08:00:00.000Z");
export const ORIGIN = "https://api.testnet.sigla.pro";
export const ADDRESS_A = "0x1111111111111111111111111111111111111111";
export const ADDRESS_B = "0x2222222222222222222222222222222222222222";
export const TOKEN = "A".repeat(43);
export const TOKEN_B = "B".repeat(43);

export function sessionOf(address: string, userId: string): UserSessionRecord {
  return {
    apiOrigin: ORIGIN,
    // 每个钱包一条自己的 refresh token：恢复时 refresh 替身按它认出是谁（SIGLA-2063）。
    refreshToken: address === ADDRESS_A ? TOKEN : TOKEN_B,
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
    createLoginChallenge: vi.fn(),
    createSession: vi.fn(),
    refreshSession: echoRefreshSession(
      sessionOf(ADDRESS_A, "user-a"),
      sessionOf(ADDRESS_B, "user-b"),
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
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    setOwnUsername: vi.fn(),
    checkUsernameAvailability: vi.fn(),
    revokeSession: vi.fn(() => Promise.resolve()),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
  };
}

export function storeOf(): UserSessionStore {
  return {
    read: (target) => {
      if (target.walletAddress === ADDRESS_A)
        return Promise.resolve(sessionOf(ADDRESS_A, "user-a"));
      if (target.walletAddress === ADDRESS_B)
        return Promise.resolve(sessionOf(ADDRESS_B, "user-b"));
      return Promise.resolve(null);
    },
    write: () => Promise.resolve(),
    removeIfTokenMatches: () => Promise.resolve(true),
    removeAllForWallet: () => Promise.resolve([]),
  };
}

export function controllerOf(
  api: UserApi,
  onSessionCleared?: (identity: {
    readonly apiOrigin: string;
    readonly walletAddress: string;
    readonly userId: string;
  }) => void,
  store: UserSessionStore = storeOf(),
) {
  return createUserSessionController({
    apiForOrigin: () => api,
    store,
    signer: null,
    resolveApiOrigin: () => ORIGIN,
    now: () => NOW,
    ...(onSessionCleared === undefined ? {} : { onSessionCleared }),
  });
}

export function cacheClearingController(api: UserApi, client: QueryClient) {
  return controllerOf(api, (identity) => {
    client.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true });
  });
}

export const KEY_A = userProfileQueryKey({
  apiOrigin: ORIGIN,
  walletAddress: ADDRESS_A,
  userId: "user-a",
});
export const KEY_B = userProfileQueryKey({
  apiOrigin: ORIGIN,
  walletAddress: ADDRESS_B,
  userId: "user-b",
});

export function textOf(container: TestInstance): string {
  const node = container.queryAll((element) => element.type === "Text")[0];
  return String(node?.props.children ?? "");
}

export function mount(
  client: QueryClient,
  controller: ReturnType<typeof controllerOf>,
  element: ReturnType<typeof createElement>,
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => {
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(UserRuntimeProvider, { deps: { session: controller } }, element),
      ),
    );
  });
  return renderer;
}
