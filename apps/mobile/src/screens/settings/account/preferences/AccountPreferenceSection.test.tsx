// iOS testnet 的访客保留公开主页入口；已登录时渲染 Wallet/Account mode 两行 + Backup & recovery 中枢入口
// （SIGLA-1548；Reset wallet 随之收进中枢），Account mode 值在权威模式未到位前留空
// （不印 "—"、不做错误态与 Retry）。
import { act, createElement, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { AccountPreferenceSection } from "./AccountPreferenceSection";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  status: "authenticated" as "authenticated" | "unauthenticated",
  address: "0x71C7656EC7ab88b098defB751B7401B5f6d8976" as string | undefined,
  mode: undefined as AccountAbstractionMode | undefined,
  push: vi.fn(),
  // 入口行持有的 sheet 控制器（ADR-0233）：AccountTypeSheet 自身的接线见其测试，这里只验「点行 = present」。
  sheet: {
    present: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
    confirm: vi.fn(),
    cancel: vi.fn(),
  },
  overview: undefined as { status: string } | undefined,
  profileEntry: false,
  sessionPresent: false,
  profileUsername: null as string | null,
  computers: undefined as { state: string }[] | undefined,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => {
  const _ = (
    message: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(/\{(\w+)\}/g, (_m, key: string) =>
          String(message.values?.[key] ?? ""),
        );
  return { useLingui: () => ({ _, i18n: { _ } }) };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#999999" }),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("../../../../platform/users/useUserProfileEntryAvailable", () => ({
  useUserProfileEntryAvailable: () => mocks.profileEntry,
}));
vi.mock("../../../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => true,
}));
vi.mock("../../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({ status: mocks.status, address: mocks.address }),
}));
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("./accountTypeCopy", () => ({
  useAccountTypeCopy: () => ({
    labels: { unified: "Unified", portfolioMargin: "Portfolio", manual: "Manual" },
  }),
}));
vi.mock("../../../wallet/backup-recovery/useBackupOverview", () => ({
  useBackupOverview: () => mocks.overview,
}));
vi.mock("../../../../platform/users/userSessionAccess", () => ({
  userSessionMetadataOf: () => (mocks.sessionPresent ? { userId: "u1" } : null),
}));
vi.mock("./AccountTypeSheet", () => ({ AccountTypeSheet: () => null }));
vi.mock("../../../../ui", () => ({
  useSheet: () => mocks.sheet,
  SettingsGroup: ({ children }: { children: ReactElement }) => children,
  SettingsRow: (props: {
    label: string;
    value?: string;
    chevron?: boolean;
    onPress?: () => void;
    testID: string;
  }) => createElement("SettingsRow", props, typeof props.label === "string" ? null : props.label),
}));

/**
 * 真 `useMasterAddress` / `useAccountMode`（`TestAccountProvider` 的 HL `userAbstraction` 替身，undefined = 一直在解析）
 * 与真 `useUserSession` / `useUserProfile`（假资料会话）；资料读在一个宏任务后落地。
 */
async function render(): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const mode = mocks.mode;
  const users = createTestUserRuntime(
    mocks.sessionPresent ? { profile: testUserProfile({ username: mocks.profileUsername }) } : {},
  );
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={client}>
        <TestAccountProvider
          account={mocks.address === undefined ? null : TEST_MASTER_ADDRESS}
          accountMode={{
            info: {
              userAbstraction: () =>
                mode === undefined ? new Promise<never>(() => undefined) : Promise.resolve(mode),
            },
          }}
        >
          <TestUserRuntimeProvider runtime={users}>
            <AccountPreferenceSection />
          </TestUserRuntimeProvider>
        </TestAccountProvider>
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return renderer.container;
}

describe("AccountPreferenceSection", () => {
  beforeEach(() => {
    mocks.status = "authenticated";
    mocks.address = "0x71C7656EC7ab88b098defB751B7401B5f6d8976";
    mocks.mode = undefined;
    mocks.overview = undefined;
    mocks.profileEntry = false;
    mocks.sessionPresent = false;
    mocks.profileUsername = null;
    mocks.computers = undefined;
    mocks.push.mockReset();
    mocks.sheet.present.mockClear();
  });

  it("访客只显示我的主页，钱包设置保持隐藏", async () => {
    mocks.status = "unauthenticated";
    const container = await render();
    expect(
      container.queryAll((e) => e.type === "SettingsRow").map((row) => row.props.label),
    ).toEqual(["My Profile"]);
  });

  it("已登录且权威账户类型还没到位：值槽留空，不印占位符", async () => {
    const container = await render();
    const rows = container.queryAll((e) => e.type === "SettingsRow");
    expect(rows).toHaveLength(4);
    const accountTypeRow = rows.find((r) => r.props.testID === "account-type-row");
    expect(accountTypeRow?.props.value).toBeUndefined();
  });

  it("权威账户类型到位后按 accountTypeCopy 显示短标签", async () => {
    mocks.mode = "unifiedAccount";
    const container = await render();
    const accountTypeRow = container
      .queryAll((e) => e.type === "SettingsRow")
      .find((r) => r.props.testID === "account-type-row");
    expect(accountTypeRow?.props.value).toBe("Unified");
  });

  it("Wallet 行短地址展示，点击进 account-detail", async () => {
    const container = await render();
    const walletRow = container
      .queryAll((e) => e.type === "SettingsRow")
      .find((r) => r.props.testID === "wallet-row");
    expect(walletRow?.props.value).toBe("0x71C7…8976");
    walletRow?.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith("/account-detail");
  });

  it("Backup & recovery 行点击进中枢；值按整体备份状态，未读回前留空，有风险时亮警示点", async () => {
    const rowOf = (container: TestInstance) =>
      container
        .queryAll((e) => e.type === "SettingsRow")
        .find((r) => r.props.testID === "backup-recovery-row");

    const pending = rowOf(await render());
    expect(pending?.props.value).toBeUndefined();
    pending?.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith("/wallet/backup-recovery");

    mocks.overview = { status: "backedUp" };
    const safe = await render();
    expect(rowOf(safe)?.props.value).toBe("Backed up");
    expect(rowOf(safe)?.props.dot).toBe(false);

    mocks.overview = { status: "atRisk" };
    const risky = await render();
    expect(rowOf(risky)?.props.value).toBe("Not backed up");
    expect(rowOf(risky)?.props.dot).toBe(true);
  });

  it("Profile 行仅在能力可用时出现（SIGLA-1631）：点击进 /profile，值显示用户名 / 待设名", async () => {
    const withoutProfile = await render();
    expect(withoutProfile.queryAll((e) => e.props.testID === "profile-row")).toHaveLength(0);

    mocks.profileEntry = true;
    mocks.sessionPresent = true;
    mocks.profileUsername = "alice";
    const named = await render();
    const namedRow = named
      .queryAll((e) => e.type === "SettingsRow")
      .find((r) => r.props.testID === "profile-row");
    expect(namedRow?.props.value).toBe("alice");
    namedRow?.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith("/profile");

    mocks.profileUsername = null;
    const unnamed = await render();
    const unnamedRow = unnamed
      .queryAll((e) => e.type === "SettingsRow")
      .find((r) => r.props.testID === "profile-row");
    expect(unnamedRow?.props.value).toBe("No username");
  });

  it("Reset wallet 不再挂在 Preferences（收进中枢底部）", async () => {
    const container = await render();
    expect(
      container.queryAll((e) => e.type === "SettingsRow" && e.props.testID === "reset-wallet-row"),
    ).toHaveLength(0);
  });

  it("点 Account mode 行拉起 AccountTypeSheet", async () => {
    const container = await render();
    const row = container
      .queryAll((e) => e.type === "SettingsRow")
      .find((r) => r.props.testID === "account-type-row");
    row?.props.onPress();
    expect(mocks.sheet.present).toHaveBeenCalledTimes(1);
  });
});
