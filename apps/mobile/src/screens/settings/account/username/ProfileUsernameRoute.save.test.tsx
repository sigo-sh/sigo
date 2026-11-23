// SIGLA-1632 组合反证：真实 UsernameScreen + 真实 ports/query/controller + 路由容器。
// 首次设名保存成功：先把 verified username 提交给表单（dirty=false、preventRemove 解除），
// 下一次 commit 后才导航回资料页；不弹放弃确认。
import { act } from "react";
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
import { createUserSessionController, userProfileQueryKey } from "@sigla/users/shell";

import { echoRefreshSession } from "../../../../platform/users/testing/echoRefreshSession";
import { ProfileUsernameRoute } from "./ProfileUsernameRoute";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";

const mocks = vi.hoisted(() => ({
  returnTo: undefined as string | undefined,
  events: [] as string[],
  blocked: false,
  dismissTo: vi.fn((href: string) => {
    mocks.events.push(`dismiss:${href}`);
  }),
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  dispatch: vi.fn(),
  setOptions: vi.fn(),
  announce: vi.fn(),
}));

vi.mock("react-native", () => ({
  Modal: "Modal",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  AccessibilityInfo: { announceForAccessibility: mocks.announce },
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ returnTo: mocks.returnTo }),
  useRouter: () => ({
    dismissTo: mocks.dismissTo,
    back: mocks.back,
    push: mocks.push,
    replace: mocks.replace,
  }),
  Redirect: (props: { href: string }) => {
    mocks.events.push(`redirect:${props.href}`);
    return null;
  },
}));
vi.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ setOptions: mocks.setOptions, dispatch: mocks.dispatch }),
  usePreventRemove: (blocked: boolean) => {
    mocks.blocked = blocked;
    mocks.events.push(`blocked:${String(blocked)}`);
  },
}));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const message = descriptor.message ?? descriptor.id;
    return message.replace(/\{(\w+)\}/g, (_, key: string) =>
      String(descriptor.values?.[key] ?? `{${key}}`),
    );
  };
  return {
    useLingui: () => ({
      _: translate,
      t: (strings: TemplateStringsArray, ...values: unknown[]) =>
        strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
      i18n: { _: translate, locale: "en-US" },
    }),
  };
});
vi.mock("@sigla/shared-kernel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/shared-kernel")>()),
  formatDateTime: (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " "),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ scrim: "scrim" }),
}));
vi.mock("../../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => true,
}));
vi.mock("../../../../ui", () => ({
  Screen: "Screen",
  BottomActionBar: "BottomActionBar",
  Button: "Button",
  Callout: "Callout",
  Card: "Card",
  Field: "Field",
  FieldError: "FieldError",
  FormScrollView: "FormScrollView",
  Toggle: "Toggle",
  Header: "Header",
  IconHero: "IconHero",
  LoadingPanel: "LoadingPanel",
  Row: "Row",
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
    setOwnUsername: vi.fn(async (_token, username) => profileOf(username)),
    checkUsernameAvailability: vi.fn(async (_token, username) => ({ username, available: true })),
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

function byTestId(root: TestInstance, testID: string): TestInstance | undefined {
  return root.queryAll((node) => node.props.testID === testID)[0];
}

beforeEach(() => {
  mocks.returnTo = undefined;
  mocks.events.length = 0;
  mocks.blocked = false;
  mocks.dismissTo.mockClear();
  mocks.back.mockReset();
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.dispatch.mockReset();
  mocks.setOptions.mockReset();
  mocks.announce.mockReset();
});

describe("ProfileUsernameRoute 保存成功组合", () => {
  it.each([undefined, "previous"])("首次设名成功返回 %s：dirty 解除后才导航", async (returnTo) => {
    mocks.returnTo = returnTo;
    const api = apiOf(profileOf(null));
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
    client.setQueryData(
      userProfileQueryKey({ apiOrigin: ORIGIN, walletAddress: ADDRESS, userId: "user-a" }),
      profileOf(null),
    );
    const renderer = createRoot({});
    await act(async () => {
      renderer.render(
        <QueryClientProvider client={client}>
          <UserRuntimeProvider deps={{ session: controller }}>
            <ProfileUsernameRoute />
          </UserRuntimeProvider>
        </QueryClientProvider>,
      );
    });

    await vi.waitFor(() => expect(byTestId(renderer.container, "username-input")).toBeDefined());
    await act(async () =>
      byTestId(renderer.container, "username-input")?.props.onChangeText("alice"),
    );
    expect(mocks.blocked).toBe(true);

    await act(async () => byTestId(renderer.container, "username-submit")?.props.onPress());
    await vi.waitFor(() => {
      if (returnTo === "previous") expect(mocks.back).toHaveBeenCalledOnce();
      else expect(mocks.dismissTo).toHaveBeenCalledWith("/profile");
    });

    const savedBlocked = mocks.events.lastIndexOf("blocked:false");
    const dismiss = mocks.events.lastIndexOf("dismiss:/profile");
    expect(savedBlocked).toBeGreaterThanOrEqual(0);
    if (returnTo !== "previous") expect(dismiss).toBeGreaterThan(savedBlocked);
    expect(byTestId(renderer.container, "username-discard-dialog")).toBeUndefined();
    expect(api.setOwnUsername).toHaveBeenCalledOnce();
  });
});
