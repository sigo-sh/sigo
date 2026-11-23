// SIGLA-1631：本人资料页各状态的呈现边界——不显示假按钮、错误不伪装成未注册、
// 观察账户不申请挑战、未设名有明确状态、离线保留只读资料并给出重试。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { UserProfile } from "@sigla/users";

import { ProfileView, type ProfileViewActions, type ProfileViewState } from "./ProfileView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => {
  const translate = (message: unknown) =>
    typeof message === "string"
      ? message
      : ((message as { message?: string; id?: string }).message ??
        (message as { id?: string }).id ??
        "");
  return {
    useLingui: () => ({ _: translate, t: translate, i18n: { _: translate } }),
  };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#808080" }),
}));
vi.mock("../../../../ui", () => ({
  Blockie: "Blockie",
  Screen: "Screen",
  Header: (props: { title: string }) => createElement("Header", props),
  Card: ({ children }: { children: ReactNode }) => createElement("Card", {}, children),
  Button: (props: { children?: ReactNode } & Record<string, unknown>) =>
    createElement("Button", props, createElement("Text", {}, props.children)),
  Callout: (props: { children?: ReactNode } & Record<string, unknown>) =>
    createElement("Callout", props, createElement("Text", {}, props.children)),
  CopyableAddress: (props: Record<string, unknown>) => createElement("CopyableAddress", props),
  DegradedNotice: (props: Record<string, unknown>) => createElement("DegradedNotice", props),
  Icon: "Icon",
  IconHero: (props: { children?: ReactNode } & Record<string, unknown>) =>
    createElement("IconHero", props, createElement("Text", {}, props.children)),
  LoadingPanel: (props: Record<string, unknown>) => createElement("LoadingPanel", props),
  StatePanel: (props: Record<string, unknown>) => createElement("StatePanel", props),
}));

const ADDRESS = "0x1111111111111111111111111111111111111111";

function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-1",
    username: "alice",
    displayName: "Alice",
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

function stateOf(overrides: Partial<ProfileViewState> = {}): ProfileViewState {
  return {
    status: "signed-out",
    walletAddress: ADDRESS,
    profile: null,
    stale: false,
    refreshing: false,
    signingOut: false,
    signedOutReason: null,
    signOutNotice: "none",
    error: null,
    loginAvailable: true,
    ...overrides,
  };
}

function actionsOf(overrides: Partial<ProfileViewActions> = {}): ProfileViewActions {
  return {
    onLogin: vi.fn(),
    onRefresh: vi.fn(),
    onSignOut: vi.fn(),
    onSwitchAccount: vi.fn(),
    onEditProfile: vi.fn(),
    onChangeUsername: vi.fn(),
    onSetUpUsername: vi.fn(),
    ...overrides,
  };
}

async function render(state: ProfileViewState, actions = actionsOf()): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(createElement(ProfileView, { state, actions }));
  });
  return renderer.container;
}

function withTestId(container: TestInstance, testID: string) {
  return container.queryAll((element) => element.props.testID === testID);
}

function textOf(container: TestInstance): string {
  const texts: string[] = [];
  const visit = (node: TestInstance | string) => {
    if (typeof node === "string") return;
    if (node.type === "Text") texts.push(String(node.props.children ?? ""));
    for (const child of node.children) visit(child);
  };
  visit(container);
  return texts.join("\n");
}

describe("本人资料页", () => {
  it("未登录：当前钱包 + Continue + 不能动资金 / 公开字段说明，页面没有任何退出按钮", async () => {
    const container = await render(stateOf());
    expect(textOf(container)).toContain("Continue with current wallet");
    expect(textOf(container)).toContain("no access to your funds");
    // mobile 会话闲置过期、没有固定寿命（SIGLA-2066）：不再写「30 天」
    expect(textOf(container)).not.toContain("30 days");
    expect(withTestId(container, "profile-wallet")).toHaveLength(1);
    expect(withTestId(container, "profile-sign-out")).toHaveLength(0);
  });

  it("登录能力未接线 ⇒ 不渲染 Continue（不开放不可用入口）", async () => {
    const container = await render(stateOf({ loginAvailable: false }));
    expect(withTestId(container, "profile-continue")).toHaveLength(0);
    expect(withTestId(container, "profile-login-unavailable")).toHaveLength(1);
  });

  it("过期 / 失效才提示重新登录", async () => {
    const invalid = await render(stateOf({ signedOutReason: "invalid" }));
    expect(textOf(invalid)).toContain("no longer valid");
    expect(withTestId(invalid, "profile-signed-out-notice")).toHaveLength(0);
    const explicit = await render(stateOf({ signedOutReason: "explicit" }));
    expect(withTestId(explicit, "profile-signed-out-notice")).toHaveLength(0);
  });

  it("闲置过期 / 判定被盗：一行可点的提示，文案分开；点了才登录（SIGLA-2066）", async () => {
    const actions = actionsOf();
    const expired = await render(stateOf({ signedOutReason: "expired" }), actions);
    expect(textOf(expired)).toContain("Sign-in expired. Tap to sign in again.");
    expect(actions.onLogin).not.toHaveBeenCalled();
    await act(async () => withTestId(expired, "profile-signed-out-notice")[0]?.props.onPress());
    expect(actions.onLogin).toHaveBeenCalledOnce();

    const compromised = await render(stateOf({ signedOutReason: "compromised" }));
    expect(textOf(compromised)).toContain(
      "Signed out to keep your account safe. Please sign in again.",
    );
  });

  it("已设名：头像 + 昵称 + @用户名 + 仅本人地址，编辑 / 改用户名 / 退出都是真实入口", async () => {
    const actions = actionsOf();
    const container = await render(stateOf({ status: "ready", profile: profileOf() }), actions);
    expect(textOf(container)).toContain("Alice");
    expect(textOf(container)).toContain("@alice");
    expect(withTestId(container, "profile-avatar")).toHaveLength(1);
    expect(withTestId(container, "profile-wallet")).toHaveLength(1);
    expect(withTestId(container, "profile-sign-out")).toHaveLength(1);
    expect(withTestId(container, "profile-unnamed")).toHaveLength(0);

    act(() => {
      withTestId(container, "profile-edit")[0]?.props.onPress();
    });
    expect(actions.onEditProfile).toHaveBeenCalledOnce();
    act(() => {
      withTestId(container, "profile-change-username")[0]?.props.onPress();
    });
    expect(actions.onChangeUsername).toHaveBeenCalledOnce();
  });

  it("无昵称：只显示用户名，不重复 @ 行", async () => {
    const container = await render(
      stateOf({
        status: "ready",
        profile: profileOf({ displayName: null }),
      }),
    );
    expect(textOf(container)).toContain("alice");
    expect(withTestId(container, "profile-username")).toHaveLength(0);
  });

  it("未设名：明确待设名 + 真实「设置用户名」入口", async () => {
    const actions = actionsOf();
    const container = await render(
      stateOf({ status: "ready", profile: profileOf({ username: null, displayName: null }) }),
      actions,
    );
    expect(withTestId(container, "profile-unnamed")).toHaveLength(1);
    expect(textOf(container)).toContain("No username yet");
    expect(withTestId(container, "profile-edit")).toHaveLength(0);
    act(() => {
      withTestId(container, "profile-setup-username")[0]?.props.onPress();
    });
    expect(actions.onSetUpUsername).toHaveBeenCalledOnce();
  });

  it("临时失败保留资料：只读展示 + 未刷新提示 + 重试回调", async () => {
    const actions = actionsOf();
    const container = await render(
      stateOf({
        status: "ready",
        profile: profileOf(),
        stale: true,
        error: "network",
      }),
      actions,
    );
    const notice = withTestId(container, "profile-stale");
    expect(notice).toHaveLength(1);
    expect(String(notice[0]?.props.message)).toContain("Couldn’t refresh your profile");
    act(() => {
      (notice[0]?.props.onRetry as () => void)();
    });
    expect(actions.onRefresh).toHaveBeenCalledOnce();
    expect(withTestId(container, "profile-sign-out")).toHaveLength(1);
  });

  it("无资料时读失败：失败 + 重试 + 仍可退出，不显示成未注册", async () => {
    const container = await render(stateOf({ status: "profile-error", error: "network" }));
    expect(withTestId(container, "profile-load-error")).toHaveLength(1);
    expect(textOf(container)).toContain("Couldn’t reach Sigla");
    expect(withTestId(container, "profile-sign-out-error")).toHaveLength(1);
    expect(textOf(container)).not.toContain("The first sign-in creates your user");
  });

  it("安全存储恢复失败：失败 + 重试，不伪装成未登录", async () => {
    const container = await render(stateOf({ status: "session-error", error: "storage" }));
    expect(withTestId(container, "profile-session-error")).toHaveLength(1);
    expect(withTestId(container, "profile-continue")).toHaveLength(0);
    expect(textOf(container)).toContain("secure storage");
  });

  it("本机清理失败：保留资料并说明仍在登录，不宣称已退出", async () => {
    const container = await render(
      stateOf({ status: "ready", profile: profileOf(), signOutNotice: "local-failed" }),
    );
    expect(withTestId(container, "profile-signout-local-failed")).toHaveLength(1);
    expect(textOf(container)).toContain("still signed in on this device");
    expect(withTestId(container, "profile-sign-out")).toHaveLength(1);
  });

  it("本机已退出但远端撤销未确认：如实提示，不复述成完全退出", async () => {
    const container = await render(stateOf({ signOutNotice: "remote-unconfirmed" }));
    expect(withTestId(container, "profile-signout-remote-unconfirmed")).toHaveLength(1);
    expect(textOf(container)).toContain("may stay valid");
  });
});
