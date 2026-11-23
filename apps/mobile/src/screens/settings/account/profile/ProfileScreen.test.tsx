// SIGLA-1708：未设名用户可使用现有用户功能，资料补全只由主动入口触发。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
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
import { ProfileScreen } from "./ProfileScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// 账户 sheet 自身在 AccountsSheet.test 里验；这里只要入口存在，不拉真切换命令进来。
vi.mock("../AccountsSheet", () => ({
  useAccountsSheet: () => ({ open: vi.fn() }),
  AccountsSheetHost: () => null,
}));
vi.mock("./ProfileUserTools", () => ({ ProfileUserTools: () => null }));
vi.mock("../../../../platform/favorites/useFavoriteSignOut", () => ({
  useFavoriteSignOut: (signOut: () => Promise<void>) => () => {
    void signOut();
  },
}));

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  replace: vi.fn(),
  dismissTo: vi.fn(),
  capability: true,
  address: "0x1111111111111111111111111111111111111111",
  loginMethod: "localSeed",
}));

vi.mock("react-native", () => ({
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({
    push: mocks.push,
    back: mocks.back,
    replace: mocks.replace,
    dismissTo: mocks.dismissTo,
  }),
  useIsFocused: () => true,
  Redirect: (props: { href: string }) => createElement("Redirect", props),
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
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
vi.mock("../../../../platform/auth/AuthGate", () => ({
  useAuthedWalletIdentity: () => ({
    address: mocks.address,
    loginMethod: mocks.loginMethod,
  }),
}));
vi.mock("../../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => mocks.capability,
}));
vi.mock("../../../../ui", () => ({
  Blockie: "Blockie",
  Screen: "Screen",
  Header: (props: { title: string }) => createElement("Header", props),
  Card: ({ children }: { children: ReactNode }) => createElement("Card", null, children),
  Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
    createElement("Button", props, createElement("Text", null, children)),
  Callout: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
    createElement("Callout", props, createElement("Text", null, children)),
  CopyableAddress: (props: Record<string, unknown>) => createElement("CopyableAddress", props),
  DegradedNotice: (props: Record<string, unknown>) => createElement("DegradedNotice", props),
  IconHero: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
    createElement("IconHero", props, createElement("Text", null, children)),
  LoadingPanel: (props: Record<string, unknown>) => createElement("LoadingPanel", props),
  StatePanel: (props: Record<string, unknown>) => createElement("StatePanel", props),
}));

function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-a",
    username: null,
    displayName: null,
    avatar: { kind: "preset", id: "default" } as const,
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

function controllerOf(api: UserApi, store: UserSessionStore = storeOf()) {
  return createUserSessionController({
    apiForOrigin: () => api,
    store,
    signer: null,
    resolveApiOrigin: () => ORIGIN,
    now: () => NOW,
  });
}

function storeOf(): UserSessionStore {
  return {
    read: async () => SESSION,
    write: async () => undefined,
    removeIfTokenMatches: async () => true,
    removeAllForWallet: async () => [],
  };
}

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((node) => node.props.testID === testID)[0];
}

async function renderScreen(controller: ReturnType<typeof controllerOf>, client?: QueryClient) {
  const queryClient = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          UserRuntimeProvider,
          { deps: { session: controller } },
          createElement(ProfileScreen),
        ),
      ),
    );
  });
  return { renderer, client: queryClient };
}

beforeEach(() => {
  mocks.push.mockReset();
  mocks.back.mockReset();
  mocks.replace.mockReset();
  mocks.dismissTo.mockReset();
  mocks.capability = true;
  mocks.address = ADDRESS;
  mocks.loginMethod = "localSeed";
});

describe("ProfileScreen 接线（SIGLA-1631 / 1632）", () => {
  it("未设名：保留会话和主动设名入口，重新进入也不强制跳转", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const first = await renderScreen(controller);
    await vi.waitFor(() =>
      expect(byTestId(first.renderer.container, "profile-setup-username")).toBeDefined(),
    );
    expect(mocks.push).not.toHaveBeenCalled();
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      userId: "user-a",
    });
    expect(byTestId(first.renderer.container, "profile-setup-username")).toBeDefined();

    await act(async () =>
      byTestId(first.renderer.container, "profile-setup-username")!.props.onPress(),
    );
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/profile/username");
    await act(async () => first.renderer.unmount());
    mocks.push.mockReset();
    await renderScreen(controller, first.client);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(controller.snapshot().sessionPresent).toBe(true);
  });

  it("登录 / 恢复只改 revision：不触发「切账户」离开", async () => {
    let resolveRead: (session: UserSessionRecord | null) => void = () => undefined;
    const store: UserSessionStore = {
      read: () =>
        new Promise((resolve) => {
          resolveRead = resolve;
        }),
      write: async () => undefined,
      removeIfTokenMatches: async () => true,
      removeAllForWallet: async () => [],
    };
    const api = apiOf();
    const controller = controllerOf(api, store);
    controller.bindWallet(ADDRESS);

    const { renderer } = await renderScreen(controller);
    expect(byTestId(renderer.container, "profile-restoring")).toBeDefined();

    await act(async () => resolveRead(SESSION));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    await vi.waitFor(() =>
      expect(byTestId(renderer.container, "profile-setup-username")).toBeDefined(),
    );

    expect(mocks.back).not.toHaveBeenCalled();
    expect(controller.snapshot().walletEpoch).toBe(0);
  });

  it("能力关闭（mainnet / Android）：深链也安全降级到设置，不渲染资料面", async () => {
    mocks.capability = false;
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const { renderer } = await renderScreen(controller);
    const redirect = renderer.container.queryAll((node) => node.type === "Redirect")[0];
    expect(redirect?.props.href).toBe("/preferences");
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
