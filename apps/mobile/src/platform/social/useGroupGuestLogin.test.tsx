// 群页访客懒登录（SIGLA-2297）：本机有可签钱包 ⇒ 一次签名登录；本机无账户 ⇒ 账户门 sheet。
// 锁住这个分叉：`SetupWalletSheet` 在 authed 分支会自动收起，误用它 = 点 Log in 没反应。
import { act, createElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useGroupGuestLogin } from "./useGroupGuestLogin";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  branch: { kind: "guest" } as
    { kind: "pending" } | { kind: "guest" } | { kind: "authed"; address: string },
  account: undefined as { address: string } | undefined,
  signIn: vi.fn(() => Promise.resolve()),
  requestLogin: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
  notify: vi.fn(),
}));

vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../auth/AuthGate", () => ({
  useAuthGateBranch: () => mocks.branch,
}));
vi.mock("../auth/useActiveSavedAccount", () => ({
  useActiveSavedAccount: () => mocks.account,
}));
vi.mock("../feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: mocks.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("../user-session/useUserSession", () => ({
  useUserSession: () => ({ signIn: mocks.signIn }),
}));

function Probe() {
  const onLogin = useGroupGuestLogin();
  return createElement("Trigger", { onPress: onLogin });
}

function triggerOf(root: Root) {
  return root.container.queryAll((node) => node.type === "Trigger")[0]!;
}

async function renderProbe() {
  const renderer = createRoot({ textComponentTypes: [] });
  await act(async () => renderer.render(createElement(Probe)));
  return renderer;
}

beforeEach(() => {
  mocks.branch = { kind: "guest" };
  mocks.account = undefined;
  mocks.signIn.mockClear();
  mocks.requestLogin.mockClear();
  mocks.notify.mockClear();
});

describe("useGroupGuestLogin", () => {
  it("本机已有可签钱包：一次签名登录，不弹账户门", async () => {
    mocks.branch = { kind: "authed", address: "0x1111111111111111111111111111111111112222" };
    mocks.account = { address: "0x1111111111111111111111111111111111112222" };
    const renderer = await renderProbe();
    await act(async () => triggerOf(renderer).props.onPress());
    expect(mocks.signIn).toHaveBeenCalledOnce();
    expect(mocks.requestLogin).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("本机无账户：打开账户门 sheet", async () => {
    const renderer = await renderProbe();
    await act(async () => triggerOf(renderer).props.onPress());
    expect(mocks.requestLogin).toHaveBeenCalledOnce();
    expect(mocks.signIn).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("authed 但没有活跃账户记录：兜底走账户门，不假装能签", async () => {
    mocks.branch = { kind: "authed", address: "0x1111111111111111111111111111111111112222" };
    const renderer = await renderProbe();
    await act(async () => triggerOf(renderer).props.onPress());
    expect(mocks.requestLogin).toHaveBeenCalledOnce();
    expect(mocks.signIn).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("签名登录真实失败：提示一次，不静默", async () => {
    mocks.branch = { kind: "authed", address: "0x1111111111111111111111111111111111112222" };
    mocks.account = { address: "0x1111111111111111111111111111111111112222" };
    mocks.signIn.mockRejectedValueOnce(new Error("nope"));
    const renderer = await renderProbe();
    await act(async () => triggerOf(renderer).props.onPress());
    await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce());
    expect(mocks.notify).toHaveBeenCalledWith("Couldn’t sign in. Please try again.", "error");
    await act(async () => renderer.unmount());
  });
});
