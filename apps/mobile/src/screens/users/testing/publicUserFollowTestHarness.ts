// 真实 users controller + HTTP adapter + QueryClient；仅替换网络、存储与原生能力。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, vi } from "vitest";

import { UserRuntimeProvider } from "@sigla/users";
import { createUserApi, createUserSessionController } from "@sigla/users/shell";

import {
  ADDRESS_A,
  ADDRESS_B,
  NOW,
  ORIGIN,
  profileOf,
  sessionOf,
  storeOf,
  TOKEN,
} from "../../../platform/users/testing/userProfileCacheTestUtils";
import { MyPublicUserScreen } from "../MyPublicUserScreen";
import { PublicUserScreen } from "../PublicUserScreen";

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const mockBoundary = vi.hoisted(() => {
  const params: Record<string, string> = { userId: "user-c" };
  return {
    push: vi.fn(),
    back: vi.fn(),
    replace: vi.fn(),
    dismissTo: vi.fn(),
    params,
    guest: false,
    profileAvailable: true,
    focused: true,
    fetch: vi.fn<typeof globalThis.fetch>(),
    listeners: new Set<() => void>(),
  };
});
// 账户 sheet 自身在 AccountsSheet.test 里验；这里只要入口存在，不拉真切换命令进来。
vi.mock("../../settings/account/AccountsSheet", () => ({
  useAccountsSheet: () => ({ open: vi.fn() }),
  AccountsSheetHost: () => null,
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("../profile/ProfileTradingSection", () => ({
  ProfileTradingSection: "ProfileTradingSection",
}));
vi.mock("../AskBotAboutTrader", () => ({ AskBotAboutTrader: "AskBotAboutTrader" }));
// 私信入口要 social runtime（本文件只验关注关系），显隐归 MessageUserButton 自己的测试
vi.mock("../MessageUserButton", () => ({ MessageUserButton: "MessageUserButton" }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: [] }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "fg", mutedForeground: "muted" }),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(() => Promise.resolve(true)) }));
vi.mock("expo-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useRouter: () => mockBoundary,
    useLocalSearchParams: () =>
      useSyncExternalStore(
        (listener) => {
          mockBoundary.listeners.add(listener);
          return () => {
            mockBoundary.listeners.delete(listener);
          };
        },
        () => mockBoundary.params,
      ),
    Redirect: "Redirect",
  };
});
vi.mock("expo-router/react-navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useIsFocused: () =>
      useSyncExternalStore(
        (listener) => {
          mockBoundary.listeners.add(listener);
          return () => {
            mockBoundary.listeners.delete(listener);
          };
        },
        () => mockBoundary.focused,
      ),
  };
});
vi.mock("../../../platform/auth/AuthGate", () => ({
  useAuthedWalletIdentity: () =>
    mockBoundary.guest ? undefined : { address: ADDRESS_A, loginMethod: "localSeed" },
  useAuthGateBranch: () =>
    mockBoundary.guest ? { kind: "guest" } : { kind: "authed", address: ADDRESS_A },
}));
vi.mock("../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => mockBoundary.profileAvailable,
}));
vi.mock("../../../platform/users/publicUserSource", () => ({
  publicUserSource: () => ({
    apiOrigin: ORIGIN,
    api: createUserApi({ fetch: mockBoundary.fetch }),
  }),
}));
vi.mock("../../../platform/favorites/useFavoriteSignOut", () => ({
  useFavoriteSignOut: (signOut: () => Promise<void>) => signOut,
}));
vi.mock("../../settings/account/profile/ProfileUserTools", () => ({
  ProfileUserTools: () => null,
}));
vi.mock("../../settings/account/setup/LoginGate", () => ({ LoginGate: "LoginGate" }));
vi.mock("../UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
vi.mock("../../../ui", () => ({
  // 入口行持有的 sheet 控制器（ADR-0233）：本旅程不打开 sheet。
  useSheet: () => ({ present: vi.fn(), confirm: vi.fn(), cancel: vi.fn() }),
  Header: ({ right, titleView, ...props }: Record<string, unknown>) =>
    createElement("Header", props, titleView as ReactNode, right as ReactNode),
  ActionMenu: ({ children, onAction, actions, ...props }: Record<string, unknown>) =>
    createElement("ActionMenu", { ...props, onAction, actions }, children as ReactNode),
  useConfirmDestructive: () => (request: { onConfirm: () => void }) => request.onConfirm(),
  useCopy: () => ({ copy: vi.fn(), isCopied: () => false }),
  ...Object.fromEntries(
    [
      "Screen",
      "Icon",
      "PullRefreshControl",
      "Card",
      "Button",
      "StatePanel",
      "LoadingPanel",
      "Callout",
      "CopyableAddress",
      "IconHero",
      "DegradedNotice",
      "SettingsGroup",
      "SettingsRow",
      "FormScrollView",
      "SearchField",
      "FieldError",
    ].map((name) => [
      name,
      ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
        createElement(
          name,
          props,
          typeof children === "string" ? createElement("Text", null, children) : children,
        ),
    ]),
  ),
}));
vi.mock("@lingui/react", () => {
  const translate = (message: string | { message?: string; id?: string }) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    useLingui: () => ({
      _: translate,
      t: translate,
      i18n: { _: translate, locale: "en-US", date: (d: Date) => d.toISOString().slice(0, 7) },
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
export const TARGET = {
  userId: "user-c",
  username: "charlie",
  displayName: null,
  avatar: { kind: "preset", id: "default" } as const,
  followerCount: 0,
  followingCount: 0,
  bio: null,
  joinedAt: "2026-10-01T00:00:00.000Z",
};
const TOKEN_B = "B".repeat(43);
const cleanup: (() => void)[] = [];
export const fixture = {
  own: profileOf(),
  followed: false,
  pendingWrite: null as Promise<Response> | null,
  pendingRead: null as Promise<Response> | null,
  readStatus: 200,
  /** 本人 → 对方的屏蔽状态（`/me/blocks/user-c`）；`blockReadStatus` 非 200 时读屏蔽失败。 */
  blocked: false,
  blockReadStatus: 200,
  /** 关注写入的服务端拒绝（如被对方屏蔽时的 403 `FOLLOW_UNAVAILABLE`）。 */
  writeRejection: null as { status: number; error: string } | null,
  requests: [] as Request[],
};

function sessionPair(token: string, user: unknown) {
  return {
    accessToken: token,
    accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    refreshToken: token,
    sessionExpiresAt: sessionOf(ADDRESS_A, "user-a").sessionExpiresAt,
    user,
  };
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
export function blockWriteRequests() {
  return fixture.requests.filter(
    (request) => ["PUT", "DELETE"].includes(request.method) && request.url.includes("/blocks/"),
  );
}
export function writeRequests() {
  return fixture.requests.filter(
    (request) => ["PUT", "DELETE"].includes(request.method) && request.url.includes("/following/"),
  );
}

export async function render(signedIn = true, entry: boolean | ReactElement = false) {
  const { createRoot } = await import("test-renderer");
  const api = createUserApi({ fetch: mockBoundary.fetch });
  const store = storeOf();
  store.read = (target) =>
    Promise.resolve(
      signedIn
        ? sessionOf(target.walletAddress, target.walletAddress === ADDRESS_B ? "user-b" : "user-a")
        : null,
    );
  const signer = {
    signLoginMessage: vi.fn((): Promise<`0x${string}`> => Promise.resolve("0x1234")),
    isCancellation: () => true,
  };
  const controller = createUserSessionController({
    apiForOrigin: (origin) => api.forOrigin(origin),
    store,
    signer,
    resolveApiOrigin: () => ORIGIN,
    now: () => NOW,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const show = (screen = entry) => {
    for (const listener of mockBoundary.listeners) listener();
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          UserRuntimeProvider,
          { deps: { session: controller } },
          typeof screen === "boolean"
            ? createElement(screen ? MyPublicUserScreen : PublicUserScreen)
            : screen,
        ),
      ),
    );
  };
  act(() => {
    controller.bindWallet(mockBoundary.guest ? null : ADDRESS_A);
    show();
  });
  const byId = (id: string) => renderer.container.queryAll((node) => node.props.testID === id)[0];
  const press = (id: string) => {
    act(() => {
      const props = byId(id).props as { onPress: () => void };
      props.onPress();
    });
  };
  cleanup.push(() => {
    act(() => renderer.unmount());
    client.clear();
  });
  return { client, controller, signer, byId, press, show, renderer };
}

beforeEach(() => {
  fixture.own = profileOf();
  fixture.followed = false;
  fixture.pendingWrite = null;
  fixture.pendingRead = null;
  fixture.readStatus = 200;
  fixture.blocked = false;
  fixture.blockReadStatus = 200;
  fixture.writeRejection = null;
  fixture.requests = [];
  mockBoundary.params = { userId: "user-c" };
  mockBoundary.guest = false;
  mockBoundary.profileAvailable = true;
  mockBoundary.focused = true;
  vi.clearAllMocks();
  mockBoundary.push.mockReset();
  mockBoundary.fetch.mockImplementation(async (input) => {
    const request = new Request(input);
    fixture.requests.push(request);
    const path = new URL(request.url).pathname;
    if (path.endsWith("/me/blocks/user-c")) {
      if (request.method === "GET" && fixture.blockReadStatus !== 200)
        return json({}, fixture.blockReadStatus);
      if (request.method !== "GET") fixture.blocked = request.method === "PUT";
      return json({ userId: "user-c", isBlocked: fixture.blocked });
    }
    if (path.endsWith("/me/following/user-c")) {
      if (request.method !== "GET") {
        if (fixture.pendingWrite) return fixture.pendingWrite;
        if (fixture.writeRejection)
          return json({ error: fixture.writeRejection.error }, fixture.writeRejection.status);
        fixture.followed = request.method === "PUT";
      } else {
        if (fixture.pendingRead) return fixture.pendingRead;
        if (fixture.readStatus !== 200) return json({}, fixture.readStatus);
      }
      return json({
        userId: "user-c",
        isFollowing:
          request.headers.get("Authorization") === `Bearer ${TOKEN_B}` ? false : fixture.followed,
      });
    }
    if (path.endsWith("/me"))
      return json(
        request.headers.get("Authorization") === `Bearer ${TOKEN_B}`
          ? profileOf({ userId: "user-b", walletAddress: ADDRESS_B, username: "bravo" })
          : fixture.own,
      );
    if (path.endsWith("/auth/challenges"))
      return json({
        challengeId: "c",
        message: "Sigla sign-in",
        expiresAt: new Date(NOW + 300000).toISOString(),
      });
    if (path.endsWith("/auth/session")) return json(sessionPair(TOKEN, fixture.own));
    // 恢复会话必经刷新（ADR-0249）：替身把 refresh token 原样当新 access 交回，请求里带的仍是 TOKEN / TOKEN_B。
    if (path.endsWith("/auth/refresh")) {
      const { refreshToken } = (await request.json()) as { refreshToken: string };
      return json(
        sessionPair(
          refreshToken,
          refreshToken === TOKEN_B
            ? profileOf({ userId: "user-b", walletAddress: ADDRESS_B, username: "bravo" })
            : fixture.own,
        ),
      );
    }
    return json({
      ...TARGET,
      followerCount: fixture.followed ? 1 : 0,
      ...(path.endsWith("/users/user-a") ? { userId: "user-a", username: "alice" } : {}),
    });
  });
});
afterEach(() => {
  cleanup.splice(0).forEach((fn) => fn());
  focusManager.setFocused(undefined);
});

export const mocks = mockBoundary;
