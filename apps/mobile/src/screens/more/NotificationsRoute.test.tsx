import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { expect, it, vi } from "vitest";

import { NotificationsRoute } from "./NotificationsRoute";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  signedOutNotice: null as "expired" | "compromised" | null,
  signIn: vi.fn(),
}));

vi.mock("react-native", () => ({ ScrollView: "ScrollView", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ _: (message: { message: string }) => message.message }),
}));
vi.mock("../../platform/notifications/useNotificationSettings", () => ({
  useNotificationSettings: () => ({
    installation: { loaded: true, subscriptions: [], revocations: [] },
    toggle: { mutate: vi.fn(), isPending: false },
    turnOffAccount: { mutate: vi.fn(), isPending: false },
    subscribed: () => false,
    available: () => false,
    canSubscribe: false,
    statusFailed: false,
    otherAccounts: [],
    signedOutNotice: mocks.signedOutNotice,
    signIn: mocks.signIn,
  }),
}));
vi.mock("../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: [], activeAddress: undefined }),
}));
vi.mock("./DmPushPreviewRow", () => ({ DmPushPreviewRow: () => null }));
vi.mock("../settings/account/SessionSignedOutNotice", () => ({
  SessionSignedOutNotice: "SessionSignedOutNotice",
}));
vi.mock("../../ui", () => ({
  Screen: "Screen",
  Header: () => null,
  SettingsGroup: ({ children }: { children: ReactNode }) => children,
  SettingsRow: ({ control }: { control: ReactNode }) => control,
  Toggle: (props: { testID: string }) => createElement("Toggle", props),
}));

it("现有 Notifications 入口显示默认关闭且不可启用的成交 / bot 提醒开关", async () => {
  const root = createRoot();
  await act(async () => root.render(<NotificationsRoute />));
  const toggles = root.container.queryAll((node) => node.type === "Toggle");
  expect(toggles.map((toggle) => toggle.props)).toMatchObject([
    { testID: "fill-notifications-toggle", on: false, disabled: true },
    { testID: "bot-notifications-toggle", on: false, disabled: true },
    // 私信两种（SIGLA-2143）：同一套可用性 / 登录门。
    { testID: "dm-notifications-toggle", on: false, disabled: true },
    { testID: "dm-request-notifications-toggle", on: false, disabled: true },
    // 群里被 @ / 被回复（SIGLA-2293）：同一套可用性 / 登录门。
    { testID: "group-mention-notifications-toggle", on: false, disabled: true },
    { testID: "group-reply-notifications-toggle", on: false, disabled: true },
    // 私密群 all 摘要（SIGLA-2307）：同一套可用性 / 登录门。
    { testID: "group-digest-notifications-toggle", on: false, disabled: true },
  ]);
  await act(async () => root.unmount());
});

it("会话闲置过期 ⇒ 顶上一行提示，点了才登录（SIGLA-2066）", async () => {
  mocks.signedOutNotice = "expired";
  const root = createRoot();
  await act(async () => root.render(<NotificationsRoute />));
  const [notice] = root.container.queryAll((node) => node.type === "SessionSignedOutNotice");
  expect(notice?.props.reason).toBe("expired");
  expect(mocks.signIn).not.toHaveBeenCalled();
  await act(async () => (notice?.props as { onSignIn: () => void }).onSignIn());
  expect(mocks.signIn).toHaveBeenCalledOnce();
  mocks.signedOutNotice = null;
  await act(async () => root.unmount());
});
