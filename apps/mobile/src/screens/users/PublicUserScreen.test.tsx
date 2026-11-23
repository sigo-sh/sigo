// SIGLA-1729：真实 users HTTP adapter、controller 与 QueryClient；只替换外部 API 和原生视图。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { UserRuntimeProvider } from "@sigla/users";
import { createUserApi } from "@sigla/users/shell";
import { publicUserQueryKeys } from "@sigla/users/testing";

import { redirectSystemPath } from "../../../app/+native-intent";
import PublicUserRoute from "../../../app/users/[userId]";
import {
  apiOf,
  controllerOf,
  mount,
  ORIGIN,
} from "../../platform/users/testing/userProfileCacheTestUtils";
import { PublicUserScreen } from "./PublicUserScreen";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  userId: "user-a",
  enabled: true,
  origin: "https://api.testnet.sigla.pro",
  fetch: vi.fn(),
  copy: vi.fn(async () => true),
  share: vi.fn(async () => ({ action: "sharedAction" })),
  notify: vi.fn(),
}));
// 账户 sheet 自身在 AccountsSheet.test 里验；这里只要入口存在，不拉真切换命令进来。
vi.mock("../settings/account/AccountsSheet", () => ({
  useAccountsSheet: () => ({ open: vi.fn() }),
  AccountsSheetHost: () => null,
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("./profile/ProfileTradingSection", () => ({
  ProfileTradingSection: "ProfileTradingSection",
}));
vi.mock("./AskBotAboutTrader", () => ({ AskBotAboutTrader: "AskBotAboutTrader" }));
vi.mock("../../platform/auth/AuthGate", () => ({ useAuthedWalletIdentity: () => undefined }));
vi.mock("../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: [] }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "fg", mutedForeground: "muted" }),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  Share: { share: mocks.share },
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.copy }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push }),
  useLocalSearchParams: () => ({ userId: mocks.userId }),
  Redirect: "Redirect",
}));
vi.mock("../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => mocks.enabled,
}));
vi.mock("../../platform/users/publicUserSource", () => ({
  publicUserSource: () => ({ apiOrigin: mocks.origin, api: createUserApi({ fetch: mocks.fetch }) }),
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
vi.mock("./UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
vi.mock("../../ui", () => ({
  ...Object.fromEntries(
    [
      "Screen",
      "Icon",
      "PullRefreshControl",
      "FormScrollView",
      "Card",
      "Button",
      "SearchField",
      "FieldError",
      "StatePanel",
      "LoadingPanel",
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
  // Header 的 right / titleView 是 props 不是 children：摊成子节点，测试才摸得到顶栏按钮
  Header: ({ right, titleView, ...props }: Record<string, unknown>) =>
    createElement("Header", props, titleView as ReactNode, right as ReactNode),
  ActionMenu: ({ children, onAction, actions, ...props }: Record<string, unknown>) =>
    createElement("ActionMenu", { ...props, onAction, actions }, children as ReactNode),
  useConfirmDestructive: () => (request: { onConfirm: () => void }) => request.onConfirm(),
  useCopy: () => ({ copy: vi.fn(), isCopied: () => false }),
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
const USER = {
  userId: "user-a",
  username: "alice",
  displayName: null,
  avatar: { kind: "upload", url: "https://media.test/avatars/u/1.webp" } as const,
  followerCount: 7,
  followingCount: 3,
  bio: null,
  joinedAt: "2026-10-01T00:00:00.000Z",
};
const cleanups: (() => void)[] = [];
function render(component: typeof PublicUserScreen) {
  const api = apiOf();
  const controller = controllerOf(api);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = mount(client, controller, createElement(component));
  cleanups.push(() => {
    act(() => renderer.unmount());
    client.clear();
  });
  const byId = (id: string) => renderer.container.queryAll((node) => node.props.testID === id)[0];
  const rerender = () =>
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          UserRuntimeProvider,
          { deps: { session: controller } },
          createElement(component, { key: `${mocks.origin}:${mocks.userId}` }),
        ),
      ),
    );
  return { renderer, byId, client, api, controller, rerender };
}
beforeEach(() => {
  mocks.push.mockReset();
  mocks.fetch.mockReset();
  mocks.copy.mockClear();
  mocks.share.mockClear();
  mocks.userId = "user-a";
  mocks.enabled = true;
  mocks.origin = ORIGIN;
  mocks.fetch.mockImplementation(
    async () =>
      new Response(JSON.stringify(USER), { headers: { "Content-Type": "application/json" } }),
  );
});
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

it("观察账户与访客主页按指定 ID 读取，无昵称回退，缓存不含私有字段或凭据", async () => {
  const { byId, client, api, controller } = render(PublicUserScreen);
  await act(async () => controller.bindWallet("0x1111111111111111111111111111111111111111"));
  await vi.waitFor(() => expect(byId("public-user-name")?.props.children).toBe("alice"));
  expect(byId("public-user-avatar")!.props.avatar).toEqual({
    kind: "upload",
    url: "https://media.test/avatars/u/1.webp",
  });
  expect(client.getQueryData(publicUserQueryKeys.profile(ORIGIN, "user-a"))).toEqual(USER);
  const request = mocks.fetch.mock.calls[0]![0];
  expect(request.url).toBe(`${ORIGIN}/api/user/v1/users/user-a`);
  expect(request.headers.has("Authorization")).toBe(false);
  expect(api.createLoginChallenge).not.toHaveBeenCalled();
});

it("访客复制与系统分享使用同一 testnet 稳定链接，改名不改变目标", async () => {
  const { byId, api, controller } = render(PublicUserScreen);
  await vi.waitFor(() => expect(byId("public-user-more")).toBeDefined());
  await act(async () => byId("public-user-more")!.props.onAction("copy"));
  expect(mocks.copy).toHaveBeenCalledWith("https://testnet.sigla.pro/users/user-a");
  expect(mocks.notify).toHaveBeenCalledWith("Link copied.", "success");
  await act(async () => byId("public-user-share")!.props.onPress());
  expect(mocks.share).toHaveBeenCalledWith({ url: "https://testnet.sigla.pro/users/user-a" });
  expect(api.createLoginChallenge).not.toHaveBeenCalled();
  expect(controller.snapshot().sessionPresent).toBe(false);
});

it("访客菜单只有复制链接，没有屏蔽入口", async () => {
  const { byId } = render(PublicUserScreen);
  await vi.waitFor(() => expect(byId("public-user-more")).toBeDefined());
  expect(byId("public-user-more")!.props.actions.map((a: { key: string }) => a.key)).toEqual([
    "copy",
  ]);
});

it("复制失败保留主页并提示，取消系统分享不提示失败", async () => {
  mocks.copy.mockResolvedValueOnce(false);
  mocks.share.mockResolvedValueOnce({ action: "dismissedAction" });
  const { byId } = render(PublicUserScreen);
  await vi.waitFor(() => expect(byId("public-user-more")).toBeDefined());
  await act(async () => byId("public-user-more")!.props.onAction("copy"));
  expect(mocks.notify).toHaveBeenCalledWith("Couldn’t share this link. Try again.", "error");
  expect(byId("public-user-name")?.props.children).toBe("alice");
  mocks.notify.mockClear();
  await act(async () => byId("public-user-share")!.props.onPress());
  expect(mocks.notify).not.toHaveBeenCalled();
});

it("他人未公开交易表现：不出地址与数据，只出占位", async () => {
  const { byId } = render(PublicUserScreen);
  await vi.waitFor(() => expect(byId("profile-stats-locked")).toBeDefined());
  expect(byId("profile-copy-address")).toBeUndefined();
  expect(byId("public-user-ask-bot")).toBeUndefined();
});

it("他人公开交易表现：出地址徽标与交易表现区", async () => {
  const address = "0x3b58a1d9000000000000000000000000000000a1";
  mocks.fetch.mockImplementation(
    async () => new Response(JSON.stringify({ ...USER, walletAddress: address })),
  );
  const { byId, renderer } = render(PublicUserScreen);
  await vi.waitFor(() => expect(byId("profile-copy-address")).toBeDefined());
  expect(byId("profile-stats-locked")).toBeUndefined();
  expect(renderer.container.queryAll((node) => node.type === "ProfileTradingSection")).toHaveLength(
    1,
  );
});

it.each([true, false])("HTTPS 主页在冷启动 initial=%s 和热态接入真实页面路由", async (initial) => {
  const path = redirectSystemPath({ path: "https://testnet.sigla.pro/users/user-a", initial });
  expect(path).toBe("/users/user-a");
  mocks.userId = path.split("/")[2]!;
  const { byId, api } = render(PublicUserRoute);
  await vi.waitFor(() => expect(byId("public-user-username")?.props.children).toBe("@alice"));
  expect(api.createLoginChallenge).not.toHaveBeenCalled();
});

it.each([
  "https://sigla.pro/users/user-a",
  "https://evil.example/users/user-a",
  "http://testnet.sigla.pro/users/user-a",
  "https://testnet.sigla.pro/users/a%2Fb",
  "https://testnet.sigla.pro/users/user-a/extra",
  "https://testnet.sigla.pro/users/user-a?network=mainnet",
  "https://secret@testnet.sigla.pro/users/user-a",
  "https://testnet.sigla.pro/users/me",
  "https://testnet.sigla.pro/users/user-a#credentials",
])("不可信或无效主页链接 %s 有独立错误落点", (path) => {
  expect(redirectSystemPath({ path, initial: false })).toBe("/users/link-error");
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("主页解析不吞掉扫码配对和既有 scheme 链接", () => {
  const pairing = "https://testnet.sigla.pro/pair?pairingId=one-time-id";
  expect(redirectSystemPath({ path: pairing, initial: true })).toBe(pairing);
  expect(redirectSystemPath({ path: "sigla://market/BTC", initial: false })).toBe(
    "sigla://market/BTC",
  );
});

it("环境切换与目标改变只展示各自的公开资料；未命名或不存在不回退本人", async () => {
  const { byId, client, controller, rerender } = render(PublicUserScreen);
  await vi.waitFor(() => expect(byId("public-user-name")?.props.children).toBe("alice"));
  mocks.origin = "https://api.other.example";
  mocks.userId = "missing-user";
  mocks.fetch.mockImplementation(async () => new Response("{}", { status: 404 }));
  await act(async () => rerender());
  await vi.waitFor(() => expect(byId("public-user-error-not-found")).toBeDefined());
  expect(byId("public-user-name")).toBeUndefined();
  expect(client.getQueryData(publicUserQueryKeys.profile(ORIGIN, "user-a"))).toEqual(USER);
  expect(controller.snapshot().sessionPresent).toBe(false);
});

it("mainnet / 非 iOS 能力关闭时深链不发请求", () => {
  mocks.enabled = false;
  const { renderer } = render(PublicUserScreen);
  expect(
    renderer.container.queryAll((node) => node.props.testID === "public-user-environment-error"),
  ).toHaveLength(1);
  expect(mocks.fetch).not.toHaveBeenCalled();
});
