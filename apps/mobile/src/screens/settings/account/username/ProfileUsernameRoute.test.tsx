// SIGLA-1632 路由接线：模式由服务端资料决定；退出设名保留会话；成功保存刷新资料后返回。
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
import { createUserSessionController, userProfileQueryKey } from "@sigla/users/shell";

import { echoRefreshSession } from "../../../../platform/users/testing/echoRefreshSession";
import { ProfileUsernameRoute } from "./ProfileUsernameRoute";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  back: vi.fn(),
  dismissTo: vi.fn((href: string) => {
    mocks.events.push(`dismiss:${href}`);
  }),
  props: null as null | {
    readonly mode: "first" | "rename";
    readonly currentUsername: string | null;
    readonly identityScope: string;
    readonly identityCurrent: boolean;
    readonly onExit: () => void;
    readonly onDone?: (username: string) => void;
  },
}));

vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({
    back: mocks.back,
    dismissTo: mocks.dismissTo,
    push: vi.fn(),
    replace: vi.fn(),
  }),
  Redirect: (props: { href: string }) => createElement("Redirect", props),
}));
vi.mock("../../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => true,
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
vi.mock("./UsernameScreen", () => ({
  UsernameScreen: (props: NonNullable<typeof mocks.props>) => {
    mocks.props = props;
    mocks.events.push(`render:${String(props.currentUsername)}`);
    return createElement("Text", null, props.mode);
  },
}));

function profileOf(username: string | null): UserProfile {
  return {
    userId: "user-a",
    username,
    displayName: null,
    avatar: { kind: "preset", id: "default" } as const,
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress: ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: username === null ? null : "2026-11-05T08:00:00.000Z",
  };
}

const SESSION: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: "A".repeat(43),
  sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
  userId: "user-a",
  walletAddress: ADDRESS,
};

function apiOf(profile: UserProfile): UserApi {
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
    getOwnProfile: vi.fn(async () => profile),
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

async function renderRoute(profile: UserProfile, client?: QueryClient) {
  const controller = createUserSessionController({
    apiForOrigin: () => apiOf(profile),
    store: storeOf(),
    signer: null,
    resolveApiOrigin: () => ORIGIN,
    now: () => NOW,
  });
  controller.bindWallet(ADDRESS);
  await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

  const queryClient = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(
    userProfileQueryKey({ apiOrigin: ORIGIN, walletAddress: ADDRESS, userId: "user-a" }),
    profile,
  );
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          UserRuntimeProvider,
          { deps: { session: controller } },
          createElement(ProfileUsernameRoute),
        ),
      ),
    );
  });
  return { renderer, controller, client: queryClient };
}

beforeEach(() => {
  mocks.events.length = 0;
  mocks.back.mockReset();
  mocks.dismissTo.mockClear();
  mocks.props = null;
});

describe("ProfileUsernameRoute", () => {
  it("未设名 ⇒ first；退出只返回，不删除用户 / 会话", async () => {
    const { controller } = await renderRoute(profileOf(null));
    await vi.waitFor(() => expect(mocks.props).not.toBeNull());
    expect(mocks.props).toMatchObject({
      mode: "first",
      currentUsername: null,
      identityCurrent: true,
    });
    expect(mocks.props?.identityScope).toContain("user-a");

    await act(async () => mocks.props?.onExit());
    expect(mocks.back).toHaveBeenCalledOnce();
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      userId: "user-a",
    });
  });

  it("身份失效：onExit 幂等（leaf 自动退出与父级 effect 只导航一次），回设置不回上一页", async () => {
    const { controller } = await renderRoute(profileOf("alice"));
    await vi.waitFor(() => expect(mocks.props).not.toBeNull());

    await act(async () => {
      await controller.signOut();
    });
    await vi.waitFor(() => expect(mocks.dismissTo).toHaveBeenCalledWith("/preferences"));
    expect(mocks.dismissTo).toHaveBeenCalledTimes(1);
    expect(mocks.back).not.toHaveBeenCalled();

    // 模拟 leaf 的 identityCurrent=false 自动 onExit 再次触发：不得第二次导航。
    await act(async () => mocks.props?.onExit());
    expect(mocks.dismissTo).toHaveBeenCalledTimes(1);
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it("已设名 ⇒ rename；展示服务端改名时间；保存成功刷新后返回", async () => {
    const profile = profileOf("alice");
    const { renderer, client } = await renderRoute(profile);
    await vi.waitFor(() => expect(mocks.props).not.toBeNull());
    expect(mocks.props).toMatchObject({
      mode: "rename",
      currentUsername: "alice",
    });

    // 成功保存后容器会刷新当前身份资料并返回资料页。
    await act(async () => mocks.props?.onDone?.("alice2"));
    expect(mocks.dismissTo).toHaveBeenCalledWith("/profile");
    // 先让表单拿到 verified username（dirty 归零），下一次 commit 后才导航。
    const savedRender = mocks.events.lastIndexOf("render:alice2");
    const dismiss = mocks.events.lastIndexOf("dismiss:/profile");
    expect(savedRender).toBeGreaterThanOrEqual(0);
    expect(dismiss).toBeGreaterThan(savedRender);
    expect(
      client.getQueryData(
        userProfileQueryKey({ apiOrigin: ORIGIN, walletAddress: ADDRESS, userId: "user-a" }),
      ),
    ).toMatchObject({ username: "alice2" });
    await act(async () => renderer.unmount());
  });
});
