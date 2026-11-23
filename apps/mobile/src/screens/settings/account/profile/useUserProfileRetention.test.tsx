// SIGLA-1631：A→B→A 后临时失败仍能只读保留**同身份**已读资料——资料缓存走 React Query，
// 不进 controller 第二份；queryKey 只含已验证身份，不含 token / revision。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import {
  UserRuntimeProvider,
  useUserProfile,
  useUserSession,
  type UserApi,
  type UserProfile,
  type UserSessionRecord,
  type UserSessionStore,
} from "@sigla/users";
import { createUserSessionController, UserApiError, userProfileQueryKey } from "@sigla/users/shell";

import { echoRefreshSession } from "../../../../platform/users/testing/echoRefreshSession";
import { UserProfileCacheSync } from "../../../../platform/users/UserProfileCacheSync";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS_A = "0x1111111111111111111111111111111111111111";
const ADDRESS_B = "0x2222222222222222222222222222222222222222";
const TOKEN = "A".repeat(43);

const SESSION: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: TOKEN,
  sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
  userId: "user-a",
  walletAddress: ADDRESS_A,
};

function profileOf(): UserProfile {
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
  };
}

function Probe() {
  const read = useUserProfile();
  const session = useUserSession();
  return createElement(
    "Text",
    null,
    [
      session.status,
      read.profile?.username ?? "-",
      read.stale ? "stale" : "fresh",
      read.error ?? "-",
    ].join("|"),
  );
}

async function textOf(container: TestInstance): Promise<string> {
  const node = container.queryAll((element) => element.type === "Text")[0];
  return String(node?.props.children ?? "");
}

describe("useUserProfile 的 A→B→A 只读保留", () => {
  it("切走再切回同身份后临时失败：保留上次资料并标记未刷新；queryKey 不含 token", async () => {
    let fail = false;
    const api: UserApi = {
      createLoginChallenge: vi.fn(),
      createSession: vi.fn(),
      refreshSession: echoRefreshSession(SESSION),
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
      getOwnProfile: vi.fn(async () => {
        if (fail) throw new UserApiError("network");
        return profileOf();
      }),
      updateOwnProfile: vi.fn(),
      uploadOwnAvatar: vi.fn(),
      removeOwnAvatar: vi.fn(),
      setOwnUsername: vi.fn(),
      checkUsernameAvailability: vi.fn(),
      revokeSession: vi.fn(async () => undefined),
      readFavorites: vi.fn(),
      syncFavorites: vi.fn(),
    };
    const store: UserSessionStore = {
      read: async (target) => (target.walletAddress === ADDRESS_A ? SESSION : null),
      write: async () => undefined,
      removeIfTokenMatches: async () => true,
      removeAllForWallet: async () => [],
    };
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store,
      signer: null,
      resolveApiOrigin: () => ORIGIN,
      now: () => NOW,
    });
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 60_000 } },
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            UserRuntimeProvider,
            { deps: { session: controller } },
            createElement("View", null, createElement(Probe), createElement(UserProfileCacheSync)),
          ),
        ),
      );
    });
    await vi.waitFor(async () =>
      expect(await textOf(renderer.container)).toBe("ready|alice|fresh|-"),
    );

    fail = true;
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    await vi.waitFor(async () =>
      expect(await textOf(renderer.container)).toBe("ready|alice|stale|network"),
    );

    const key = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
    expect(JSON.stringify(key)).not.toContain(TOKEN);
    expect(JSON.stringify(key)).not.toContain("revision");

    // 明确退出 ⇒ 该身份内存资料被清掉（切走本身不删，见上）。
    await controller.signOut();
    await vi.waitFor(() => expect(client.getQueryData(key)).toBeUndefined());
  });
});
