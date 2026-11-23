// SIGLA-1633 / Q20：强制离开的顺序契约——先把 `isIdentityCurrent=false` 提交给编辑器，
// 让 dirty guard 放行，下一次 effect 才导航回设置；不能在同一个 handler 里 setState + 同步导航。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  UserRuntimeProvider,
  type UserApi,
  type UserProfile,
  type UserSessionRecord,
  type UserSessionStore,
} from "@sigla/users";
import { createUserSessionController } from "@sigla/users/shell";

import { echoRefreshSession } from "../../../../platform/users/testing/echoRefreshSession";
import { ProfileEditRoute } from "./ProfileEditRoute";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  dismissTo: vi.fn((href: string) => {
    mocks.events.push(`dismiss:${href}`);
  }),
}));

vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ dismissTo: mocks.dismissTo, back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  Redirect: (props: { href: string }) => createElement("Redirect", props),
}));
vi.mock("@lingui/react", () => {
  const translate = (message: unknown) =>
    typeof message === "string"
      ? message
      : ((message as { message?: string; id?: string }).message ??
        (message as { id?: string }).id ??
        "");
  return {
    useLingui: () => ({ _: translate, t: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
vi.mock("../../../../ui", () => ({
  LoadingPanel: (props: Record<string, unknown>) => createElement("LoadingPanel", props),
}));
vi.mock("../../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => true,
}));
vi.mock("./edit/useProfileAvatarActions", () => ({
  useProfileAvatarActions: () => ({
    busy: false,
    problem: null,
    upload: () => undefined,
    remove: () => undefined,
  }),
}));
vi.mock("./edit/ProfileEditScreen", () => ({
  ProfileEditScreen: (props: { readonly isIdentityCurrent: boolean }) => {
    mocks.events.push(`render:${String(props.isIdentityCurrent)}`);
    return createElement("Text", null, String(props.isIdentityCurrent));
  },
}));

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
    walletAddress: ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
  };
}

const SESSION: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: "A".repeat(43),
  sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
  userId: "user-a",
  walletAddress: ADDRESS,
};

function apiOf(): UserApi {
  return {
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
    getOwnProfile: vi.fn(async () => profileOf()),
    updateOwnProfile: vi.fn(),
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    setOwnUsername: vi.fn(),
    checkUsernameAvailability: vi.fn(),
    revokeSession: vi.fn(async () => undefined),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
  };
}

function storeOf(): UserSessionStore {
  return {
    read: async () => SESSION,
    write: async () => undefined,
    removeIfTokenMatches: async () => true,
    removeAllForWallet: async () => [],
  };
}

beforeEach(() => {
  mocks.events.length = 0;
  mocks.dismissTo.mockClear();
});

describe("ProfileEditRoute 强制离开顺序", () => {
  it("会话失效：先渲染 isIdentityCurrent=false，再导航回设置", async () => {
    const api = apiOf();
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store: storeOf(),
      signer: null,
      resolveApiOrigin: () => ORIGIN,
      now: () => NOW,
    });
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            UserRuntimeProvider,
            { deps: { session: controller } },
            createElement(ProfileEditRoute),
          ),
        ),
      );
    });
    await vi.waitFor(() => expect(mocks.events).toContain("render:true"));

    await act(async () => {
      await controller.signOut();
    });
    await vi.waitFor(() => expect(mocks.dismissTo).toHaveBeenCalledWith("/preferences"));

    const falseIndex = mocks.events.lastIndexOf("render:false");
    const trueIndex = mocks.events.lastIndexOf("render:true");
    const dismissIndex = mocks.events.lastIndexOf("dismiss:/preferences");
    expect(falseIndex).toBeGreaterThan(trueIndex);
    expect(dismissIndex).toBeGreaterThan(falseIndex);
  });

  it("冷启 /me 未到时显示加载，不把 loading 当「没资料」弹回；读取完成后才进编辑器", async () => {
    let resolveProfile: (profile: UserProfile) => void = () => undefined;
    const api = apiOf();
    api.getOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((resolve) => {
          resolveProfile = resolve;
        }),
    );
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store: storeOf(),
      signer: null,
      resolveApiOrigin: () => ORIGIN,
      now: () => NOW,
    });
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            UserRuntimeProvider,
            { deps: { session: controller } },
            createElement(ProfileEditRoute),
          ),
        ),
      );
    });
    await vi.waitFor(() =>
      expect(
        renderer.container.queryAll((element) => element.type === "LoadingPanel"),
      ).toHaveLength(1),
    );
    expect(renderer.container.queryAll((element) => element.type === "Redirect")).toHaveLength(0);
    expect(mocks.events).not.toContain("render:true");

    await act(async () => {
      resolveProfile(profileOf());
    });
    await vi.waitFor(() => expect(mocks.events).toContain("render:true"));
    expect(renderer.container.queryAll((element) => element.type === "Redirect")).toHaveLength(0);
  });
});
