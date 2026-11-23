// SIGLA-1732：真实 HTTP adapter 与共享分页查询，仅替换原生组件、导航和网络边界。
import { act, createElement, type ReactNode } from "react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { UserRuntimeProvider, type PublicUser } from "@sigla/users";
import { createUserApi } from "@sigla/users/shell";
import { publicUserQueryKeys } from "@sigla/users/testing";

import {
  apiOf,
  controllerOf,
  mount,
  ORIGIN,
} from "../../platform/users/testing/userProfileCacheTestUtils";
import { PublicUserListScreen } from "./PublicUserListScreen";

const boundary = vi.hoisted(() => ({
  userId: "user-a",
  direction: "following",
  origin: "https://api.testnet.sigla.pro",
  fetch: vi.fn<typeof globalThis.fetch>(),
  push: vi.fn(),
}));
vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({
  useRouter: () => boundary,
  useLocalSearchParams: () => boundary,
  Redirect: "Redirect",
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
vi.mock("../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => true,
}));
vi.mock("../../platform/users/publicUserSource", () => ({
  publicUserSource: () => ({
    apiOrigin: boundary.origin,
    api: createUserApi({ fetch: boundary.fetch }),
  }),
}));
vi.mock("./UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
vi.mock("../../ui", () => ({
  ...Object.fromEntries(
    [
      "Screen",
      "Header",
      "Button",
      "StatePanel",
      "LoadingPanel",
      "EmptyState",
      "PullRefreshControl",
      "SettingsRow",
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
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data: unknown[];
    renderItem: (input: { item: unknown }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) =>
    createElement(
      "List",
      null,
      ListHeaderComponent,
      ...data.map((item) => renderItem({ item })),
      ListFooterComponent,
    ),
}));
vi.mock("@lingui/react", () => {
  const translate = (message: string | { message?: string; id?: string }) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    useLingui: () => ({ _: translate, t: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const USER: PublicUser = {
  userId: "user-b",
  username: "bob",
  displayName: "A very long public display name",
  avatar: { kind: "upload", url: "https://media.test/avatars/u/1.webp" } as const,
  followerCount: 2,
  followingCount: 1,
};
const item = (user = USER) => ({ user, followedAt: "2026-10-29T00:00:00.000Z" });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const cleanups: (() => void)[] = [];
function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const controller = controllerOf(apiOf());
  const renderer = mount(
    client,
    controller,
    createElement(PublicUserListScreen, { key: boundary.origin }),
  );
  const byId = (id: string) => renderer.container.queryAll((node) => node.props.testID === id)[0];
  cleanups.push(() => {
    act(() => renderer.unmount());
    client.clear();
  });
  return {
    byId,
    renderer,
    client,
    rerender: () =>
      renderer.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            UserRuntimeProvider,
            { deps: { session: controller } },
            createElement(PublicUserListScreen, { key: boundary.origin }),
          ),
        ),
      ),
  };
}
beforeEach(() => {
  Object.assign(boundary, { userId: "user-a", direction: "following", origin: ORIGIN });
  boundary.push.mockReset();
  boundary.fetch.mockReset();
});
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

it("游客分页失败保留已加载用户，重试去重，末尾与连续浏览可用", async () => {
  boundary.fetch
    .mockResolvedValueOnce(json({ items: [item()], nextCursor: "opaque_cursor" }))
    .mockResolvedValueOnce(json({}, 503))
    .mockResolvedValueOnce(
      json({
        items: [
          item(),
          item({ ...USER, userId: "user-c", username: "charlie", displayName: null }),
        ],
        nextCursor: null,
      }),
    );
  const { byId, renderer } = render();
  await vi.waitFor(() => expect(byId("public-user-list-user-b")).toBeDefined());
  await act(async () => byId("public-user-list-more")!.props.onPress());
  await vi.waitFor(() => expect(byId("public-user-list-page-error")).toBeDefined());
  expect(byId("public-user-list-user-b")).toBeDefined();
  await act(async () => byId("public-user-list-more")!.props.onPress());
  await vi.waitFor(() => expect(byId("public-user-list-end")).toBeDefined());
  expect(
    renderer.container.queryAll((node) => node.props.testID === "public-user-list-user-b"),
  ).toHaveLength(1);
  expect(byId("public-user-list-user-c")).toBeDefined();
  await act(async () => byId("public-user-list-user-c")!.props.onPress());
  expect(boundary.push).toHaveBeenCalledWith({
    pathname: "/users/[userId]",
    params: { userId: "user-c" },
  });
  const requests = boundary.fetch.mock.calls.map(([input]) => new Request(input));
  expect(requests.map((request) => new URL(request.url).search)).toEqual([
    "?limit=20",
    "?limit=20&cursor=opaque_cursor",
    "?limit=20&cursor=opaque_cursor",
  ]);
  expect(requests.every((request) => !request.headers.has("Authorization"))).toBe(true);
});

it("初次失败不伪装空列表，主动刷新可恢复真实空态", async () => {
  boundary.fetch
    .mockResolvedValueOnce(json({}, 429))
    .mockResolvedValueOnce(json({ items: [], nextCursor: null }));
  const { byId } = render();
  await vi.waitFor(() => expect(byId("public-user-error-rate-limited")).toBeDefined());
  expect(byId("public-user-list-empty")).toBeUndefined();
  await act(async () => byId("public-user-error-rate-limited")!.props.onRetry());
  await vi.waitFor(() => expect(byId("public-user-list-empty")).toBeDefined());
});

it("方向、目标和环境切换从首页开始，不复用旧游标或用户项", async () => {
  boundary.fetch
    .mockResolvedValueOnce(json({ items: [item()], nextCursor: "only_for_a_following" }))
    .mockResolvedValue(json({ items: [], nextCursor: null }));
  const { byId, rerender } = render();
  await vi.waitFor(() => expect(byId("public-user-list-user-b")).toBeDefined());
  boundary.direction = "followers";
  await act(async () => rerender());
  await vi.waitFor(() => expect(byId("public-user-list-empty")).toBeDefined());
  expect(byId("public-user-list-user-b")).toBeUndefined();
  boundary.userId = "user-c";
  await act(async () => rerender());
  await vi.waitFor(() => expect(boundary.fetch).toHaveBeenCalledTimes(3));
  boundary.origin = "https://api.other.example";
  await act(async () => rerender());
  await vi.waitFor(() => expect(boundary.fetch).toHaveBeenCalledTimes(4));
  expect(boundary.fetch.mock.calls.map(([input]) => new Request(input).url)).toEqual([
    `${ORIGIN}/api/user/v1/users/user-a/following?limit=20`,
    `${ORIGIN}/api/user/v1/users/user-a/followers?limit=20`,
    `${ORIGIN}/api/user/v1/users/user-c/followers?limit=20`,
    "https://api.other.example/api/user/v1/users/user-c/followers?limit=20",
  ]);
});

it("初次加载可见，恢复前台和主动刷新更新列表并作废公开计数", async () => {
  let resolve!: (value: Response) => void;
  boundary.fetch
    .mockReturnValueOnce(
      new Promise<Response>((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(json({ items: [item()], nextCursor: null }))
    .mockResolvedValueOnce(json({ items: [], nextCursor: null }));
  const { byId, client } = render();
  expect(byId("public-user-list-loading")).toBeDefined();
  await act(async () => resolve(json({ items: [], nextCursor: null })));
  await vi.waitFor(() => expect(byId("public-user-list-empty")).toBeDefined());
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await vi.waitFor(() => expect(byId("public-user-list-user-b")).toBeDefined());
  const profileKey = publicUserQueryKeys.profile(ORIGIN, "user-a");
  client.setQueryData(profileKey, { ...USER, userId: "user-a" });
  await act(async () => byId("public-user-list-refresh")!.props.onPress());
  await vi.waitFor(() => expect(byId("public-user-list-empty")).toBeDefined());
  expect(byId("public-user-list-user-b")).toBeUndefined();
  expect(client.getQueryState(profileKey)?.isInvalidated).toBe(true);
});
