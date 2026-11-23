import { expect, it, vi } from "vitest";

import { mocks, render } from "../../users/testing/publicUserFollowTestHarness";

// 先注册原生边界替身，再加载跨页面流程，避免 Node 解析 React Native 的 Flow 入口。
const { AccountPreferenceSection } = await import("./preferences/AccountPreferenceSection");

// 账户 sheet 自身在 AccountsSheet.test 里验；这里只要入口存在，不拉真切换命令进来。
vi.mock("./AccountsSheet", () => ({
  useAccountsSheet: () => ({ open: vi.fn() }),
  AccountsSheetHost: () => null,
}));
vi.mock("./preferences/useCurrentAccountTypeLabel", () => ({
  useCurrentAccountTypeLabel: () => undefined,
}));
vi.mock("../../wallet/backup-recovery/useBackupOverview", () => ({
  useBackupOverview: () => undefined,
}));
vi.mock("./preferences/AccountTypeSheet", () => ({ AccountTypeSheet: "AccountTypeSheet" }));
// 设备管理保留在设置组中，其原生存储和独立请求不参与公开用户导航旅程。
vi.mock("../../../platform/users/mobileUserSession", () => ({
  mobileUserSession: { snapshot: vi.fn(), signOut: vi.fn() },
}));
vi.mock("../../../platform/users/userSessionSecureStore", () => ({
  userSessionSecureStore: { read: vi.fn() },
}));
vi.mock("./useComputerDevices", () => ({
  useComputerDevices: () => ({ list: { data: [] } }),
}));

function connectRoutes(screen: Awaited<ReturnType<typeof render>>) {
  mocks.push.mockImplementation(
    (destination: string | { pathname: string; params?: Record<string, string> }) => {
      const path = typeof destination === "string" ? destination : destination.pathname;
      mocks.params = typeof destination === "string" ? {} : (destination.params ?? {});
      switch (path) {
        case "/users/me":
          screen.show(true);
          break;
        case "/users/[userId]":
          screen.show(false);
          break;
        default:
          throw new Error(`Unexpected route: ${path}`);
      }
    },
  );
}

it("我的主页入口使用当前用户身份进入已有本人主页", async () => {
  const screen = await render(true, <AccountPreferenceSection />);
  connectRoutes(screen);
  expect(screen.byId("account-my-profile")?.props.label).toBe("My Profile");
  // Find User 已并入统一搜索（ADR-0251），设置里不再有独立入口。
  expect(screen.byId("account-find-user")).toBeUndefined();
  await screen.press("account-my-profile");
  await vi.waitFor(() =>
    expect(
      screen.renderer.container.queryAll((node) => node.type === "Redirect")[0]?.props.href,
    ).toEqual({ pathname: "/users/[userId]", params: { userId: "user-a" } }),
  );
});

it("未开放用户功能的构建保留钱包设置，不显示公开用户入口", async () => {
  mocks.profileAvailable = false;
  const screen = await render(true, <AccountPreferenceSection />);
  expect(screen.byId("wallet-row")).toBeDefined();
  expect(screen.byId("account-my-profile")).toBeUndefined();
  expect(screen.byId("account-find-user")).toBeUndefined();
});
