// SIGLA-1633 组合反证：真实 ProfileEditScreen + 真实保存 adapter/query + 路由容器。
// 保存成功后必须等 editor 的 baseline commit（dirty=false）再导航，旧 usePreventRemove 不得弹放弃确认。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  UserRuntimeProvider,
  type ProfileUpdate,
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
  returnTo: undefined as string | undefined,
  dismissTo: vi.fn(),
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  usePreventRemove: vi.fn(),
  setOptions: vi.fn(),
  dispatch: vi.fn(),
}));

vi.mock("./edit/useProfileAvatarActions", () => ({
  useProfileAvatarActions: () => ({
    busy: false,
    problem: null,
    upload: () => undefined,
    remove: () => undefined,
  }),
}));
vi.mock("react-native", () => ({
  Modal: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("Modal", props, children),
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ returnTo: mocks.returnTo }),
  useRouter: () => ({
    dismissTo: mocks.dismissTo,
    back: mocks.back,
    push: mocks.push,
    replace: mocks.replace,
  }),
  Redirect: (props: { href: string }) => createElement("Redirect", props),
}));
vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: mocks.setOptions, dispatch: mocks.dispatch }),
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
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ scrim: "#000000" }),
}));
vi.mock("../../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => true,
}));
vi.mock("../../../../ui", () => ({
  Blockie: "Blockie",
  Screen: "Screen",
  LoadingPanel: (props: Record<string, unknown>) => createElement("LoadingPanel", props),
  Header: (props: { title: string }) => createElement("Header", props),
  FormScrollView: ({ children }: { children: ReactNode }) =>
    createElement("FormScrollView", null, children),
  BottomActionBar: ({ children }: { children: ReactNode }) =>
    createElement("BottomActionBar", null, children),
  Field: (props: {
    testID: string;
    value: string;
    editable: boolean;
    onChangeText: (text: string) => void;
  }) => createElement("Field", props),
  TextareaField: (props: { testID: string; value: string }) =>
    createElement("TextareaField", props),
  Toggle: (props: { testID: string; on: boolean }) => createElement("Toggle", props),
  SettingsGroup: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("SettingsGroup", props, children),
  SettingsRow: ({
    testID,
    label,
    sub,
    control,
  }: {
    testID?: string;
    label?: ReactNode;
    sub?: ReactNode;
    control?: ReactNode;
  }) =>
    createElement(
      "SettingsRow",
      { testID },
      typeof label === "string" || typeof label === "number"
        ? createElement("Text", null, label)
        : label,
      typeof sub === "string" || typeof sub === "number" ? createElement("Text", null, sub) : sub,
      control,
    ),
  FieldError: ({ children, testID }: { children: ReactNode; testID?: string }) =>
    createElement("FieldError", { testID }, createElement("Text", null, children)),
  Button: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("Button", props, createElement("Text", null, children)),
  Card: ({ children }: { children: ReactNode }) => createElement("Card", null, children),
  IconHero: ({ title, children }: { title: ReactNode; children: ReactNode }) =>
    createElement("IconHero", { title }, createElement("Text", null, children)),
}));

function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-a",
    username: "alice",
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
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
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
    updateOwnProfile: vi.fn(async (_token, update: ProfileUpdate) =>
      profileOf({
        displayName: update.displayName === undefined ? null : update.displayName,
      }),
    ),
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

function byTestId(root: TestInstance, testID: string): TestInstance | undefined {
  return root.queryAll((node) => node.props.testID === testID)[0];
}

beforeEach(() => {
  mocks.returnTo = undefined;
  mocks.dismissTo.mockReset();
  mocks.back.mockReset();
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.usePreventRemove.mockReset();
  mocks.setOptions.mockReset();
  mocks.dispatch.mockReset();
});

describe("ProfileEditRoute 保存成功组合", () => {
  it.each([undefined, "previous"])("保存成功返回 %s：dirty 解除后才导航", async (returnTo) => {
    mocks.returnTo = returnTo;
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

    await vi.waitFor(() =>
      expect(byTestId(renderer.container, "profile-edit-display-name")).toBeDefined(),
    );
    await act(async () =>
      byTestId(renderer.container, "profile-edit-display-name")?.props.onChangeText("Alice"),
    );
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));

    await act(async () => byTestId(renderer.container, "profile-edit-save")?.props.onPress());
    await vi.waitFor(() => {
      if (returnTo === "previous") expect(mocks.back).toHaveBeenCalledOnce();
      else expect(mocks.dismissTo).toHaveBeenCalledWith("/profile");
    });

    // 导航时 editor 的 dirty guard 已经解除（不是带着 blocked=true 返回）。
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
    expect(byTestId(renderer.container, "profile-edit-discard-dialog")).toBeUndefined();
    expect(api.updateOwnProfile).toHaveBeenCalledOnce();
  });
});
