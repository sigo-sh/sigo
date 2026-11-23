// 抽屉触发件（SIGLA-2351）：三态都点开抽屉；读屏名带当前账户（authed）/ 未登录（guest）。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { DrawerAvatarTrigger } from "./DrawerAvatarTrigger";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ADDRESS = "0x1111111111111111111111111111111111112222";

const mocks = vi.hoisted(() => ({
  branch: "authed" as "pending" | "guest" | "authed",
  openDrawer: vi.fn(),
  profile: null as null | { username: string },
  activity: { pendingSignRequests: 0, unreadNotifications: 0, hasActivity: false },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: "26.0" },
  Pressable: "Pressable",
  View: "View",
}));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, string> },
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const text = descriptor.message ?? descriptor.id;
    return text.replace(/\{(\w+)\}/g, (_m, key: string) => descriptor.values?.[key] ?? "");
  };
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../platform/auth/AuthGate", () => ({
  AuthGate: ({
    pending,
    guest,
    authed,
  }: {
    pending: ReactNode;
    guest: ReactNode;
    authed: (address: string) => ReactNode;
  }) => (mocks.branch === "pending" ? pending : mocks.branch === "guest" ? guest : authed(ADDRESS)),
  useAuthedWalletIdentity: () => ({ address: ADDRESS, loginMethod: "local" }),
}));
vi.mock("../../../platform/auth/loginIdentity", () => ({
  deriveWalletDisplayName: () => "Main",
}));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: [] }),
}));
vi.mock("../../../platform/navigation/drawer/drawerController", () => ({
  openDrawer: mocks.openDrawer,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "text3" }),
}));
vi.mock("../../../platform/users/useUserProfileEntryAvailable", () => ({
  useUserProfileEntryAvailable: () => true,
}));
vi.mock("../../../ui", () => ({
  Blockie: "Blockie",
  Icon: "Icon",
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children: ReactNode }) =>
    createElement("SkeletonBlocks", null, children),
  supportsLiquidGlass: (platform: { OS: string; Version: string | number }) =>
    platform.OS === "ios" && Number.parseInt(String(platform.Version), 10) >= 26,
}));
vi.mock("../../users/UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
vi.mock("./useDrawerActivity", () => ({ useDrawerActivity: () => mocks.activity }));

let renderer: ReturnType<typeof createRoot> | null = null;

async function renderTrigger(): Promise<TestInstance> {
  renderer = createRoot();
  // 真 `useUserProfile` 读假资料会话（有 profile = 已登录 ready）；资料读在一个宏任务后落地。
  const profile = mocks.profile;
  const users = createTestUserRuntime(
    profile === null ? {} : { profile: testUserProfile({ username: profile.username }) },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer?.render(
      <QueryClientProvider client={client}>
        <TestUserRuntimeProvider runtime={users}>
          <DrawerAvatarTrigger testID="trigger" />
        </TestUserRuntimeProvider>
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return renderer.container.queryAll((node) => node.props.testID === "trigger")[0]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.profile = null;
  mocks.activity = { pendingSignRequests: 0, unreadNotifications: 0, hasActivity: false };
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe("DrawerAvatarTrigger", () => {
  it("authed：Blockie，读屏名带当前账户名，点按打开抽屉", async () => {
    mocks.branch = "authed";
    const trigger = await renderTrigger();

    expect(trigger.props.accessibilityRole).toBe("button");
    // iOS 26+ 宿主框 36，系统玻璃扩成视觉 44、距边 16，与内容左缘对齐
    expect(trigger.props.className).toContain("h-[36px]");
    expect(trigger.props.className).toContain("w-[36px]");
    expect(trigger.props.accessibilityLabel).toBe("Open menu, current account Main");
    expect(trigger.queryAll((n) => n.type === "Blockie")).toHaveLength(1);
    await act(async () => trigger.props.onPress());
    expect(mocks.openDrawer).toHaveBeenCalledTimes(1);
  });

  it("authed 且有用户名：显示资料头像", async () => {
    mocks.branch = "authed";
    mocks.profile = { username: "alice" };
    const trigger = await renderTrigger();

    expect(trigger.queryAll((n) => n.type === "UserAvatar")).toHaveLength(1);
    expect(trigger.queryAll((n) => n.type === "Blockie")).toHaveLength(0);
  });

  it("guest：访客人像，读屏名「未登录」，照样打开抽屉", async () => {
    mocks.branch = "guest";
    const trigger = await renderTrigger();

    expect(trigger.props.accessibilityLabel).toBe("Open menu, not logged in");
    await act(async () => trigger.props.onPress());
    expect(mocks.openDrawer).toHaveBeenCalledTimes(1);
  });

  it("pending：圆骨架，也能打开抽屉", async () => {
    mocks.branch = "pending";
    const trigger = await renderTrigger();

    expect(trigger.props.accessibilityLabel).toBe("Open menu");
    expect(trigger.queryAll((n) => n.type === "Skeleton")).toHaveLength(1);
    await act(async () => trigger.props.onPress());
    expect(mocks.openDrawer).toHaveBeenCalledTimes(1);
  });

  // 红点真值表（§4）：只由未读通知与待签名请求驱动，两处都 0 就没红点；guest 永远不带。
  it.each([
    { label: "都没有", pending: 0, unread: 0, dot: false },
    { label: "只有未读通知", pending: 0, unread: 2, dot: true },
    { label: "只有待签名请求", pending: 1, unread: 0, dot: true },
    { label: "两者都有", pending: 3, unread: 1, dot: true },
  ])("authed + $label：红点 $dot", async ({ pending, unread, dot }) => {
    mocks.branch = "authed";
    mocks.activity = {
      pendingSignRequests: pending,
      unreadNotifications: unread,
      hasActivity: pending > 0 || unread > 0,
    };
    const trigger = await renderTrigger();

    expect(trigger.queryAll((n) => n.props.testID === "trigger-dot")).toHaveLength(dot ? 1 : 0);
    expect(trigger.props.accessibilityLabel).toBe(
      dot ? "Open menu, current account Main, new activity" : "Open menu, current account Main",
    );
  });

  it("guest：有未读也不带红点", async () => {
    mocks.branch = "guest";
    mocks.activity = { pendingSignRequests: 2, unreadNotifications: 5, hasActivity: true };
    const trigger = await renderTrigger();

    expect(trigger.queryAll((n) => n.props.testID === "trigger-dot")).toHaveLength(0);
    expect(trigger.props.accessibilityLabel).toBe("Open menu, not logged in");
  });
});
