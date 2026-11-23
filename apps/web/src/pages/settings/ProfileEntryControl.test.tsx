/**
 * ProfileEntryControl —— Settings Profile / Username 行的登出 / 加载 / 出错 / 就绪态（SIGLA-1921）。
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { UserProfile } from "@sigla/users";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
  type TestUserRuntimeOptions,
} from "@sigla/users/testing";

import { ProfileEntryControl } from "./ProfileEntryControl";

const state = vi.hoisted(() => ({ openLogin: vi.fn() }));

vi.mock("@/platform/auth/loginDialogStore", () => ({ useOpenLoginDialog: () => state.openLogin }));
vi.mock("@/account", () => ({
  ProfileDialog: ({ mode }: { mode: string }) => <div data-testid={`dialog-${mode}`} />,
  PublicUserAvatar: () => null,
}));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
beforeEach(() => {
  vi.clearAllMocks();
});

/** 真 `useUserSession` / `useUserProfile` / `useUserSessionActions` 跑在假资料会话上。 */
const view = (kind: "profile" | "username", options: TestUserRuntimeOptions = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestUserRuntimeProvider runtime={createTestUserRuntime(options)}>
        <I18nProvider i18n={i18n}>
          <ProfileEntryControl kind={kind} />
        </I18nProvider>
      </TestUserRuntimeProvider>
    </QueryClientProvider>,
  );

describe("ProfileEntryControl", () => {
  it("登出态点行：唤起登录框", () => {
    const { getByTestId } = view("username", { snapshot: { status: "signed-out" } });
    fireEvent.click(getByTestId("settings-username-action"));
    expect(state.openLogin).toHaveBeenCalledOnce();
  });

  it("读档中：行禁用", () => {
    const { getByTestId } = view("profile", {
      profile: testUserProfile(),
      session: { readProfile: () => new Promise<UserProfile>(() => undefined) },
    });
    expect((getByTestId("settings-profile-action") as HTMLButtonElement).disabled).toBe(true);
  });

  it("读档出错：行内 Refresh 重读资料", async () => {
    const readProfile = vi.fn(() => Promise.reject<UserProfile>(new Error("x")));
    const { findByTestId } = view("username", {
      profile: testUserProfile(),
      session: { readProfile },
    });
    fireEvent.click(await findByTestId("settings-username-action-retry"));
    await waitFor(() => expect(readProfile).toHaveBeenCalledTimes(2));
  });

  it("就绪：Username 显示 @name，点击开 username 弹窗", async () => {
    const { findByTestId, getByTestId, queryByTestId } = view("username", {
      profile: testUserProfile({ username: "alice", displayName: "Alice" }),
    });
    await waitFor(async () =>
      expect((await findByTestId("settings-username-action")).textContent).toContain("@alice"),
    );
    expect(queryByTestId("dialog-username")).toBeNull();
    fireEvent.click(getByTestId("settings-username-action"));
    expect(queryByTestId("dialog-username")).not.toBeNull();
  });
});
