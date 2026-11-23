import { act, createElement, useEffect } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import type { UserSessionSnapshot } from "@sigla/users";
import { createTestUserRuntime, TestUserRuntimeProvider } from "@sigla/users/testing";

import { SignInFailed, useUserSession, type UserSessionState } from "./useUserSession";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  snapshot: {} as UserSessionSnapshot,
  login: vi.fn(),
  capable: true,
  active: undefined as { address: string } | undefined,
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => mocks.capable,
}));
vi.mock("../auth/activeAccountStore", () => ({ activeAccountStore: { read: () => mocks.active } }));
vi.mock("../users/mobileUserSession", () => ({
  mobileUserSession: { snapshot: () => mocks.snapshot, login: mocks.login },
}));
vi.mock("../users/userSessionSecureStore", () => ({
  userSessionSecureStore: { read: vi.fn() },
}));

const WALLET = "0x1111111111111111111111111111111111111111";
const OTHER_WALLET = "0x2222222222222222222222222222222222222222";
const USER = "f8b15865-0000-4000-8000-000000000001";
const ACCOUNT = { address: WALLET, source: { kind: "localSeed" } } as unknown as SavedAccount;

function snapshotOf(overrides: Partial<UserSessionSnapshot> = {}): UserSessionSnapshot {
  return {
    status: "ready",
    walletAddress: WALLET,
    apiOrigin: "https://api.testnet.sigla.pro",
    userId: USER,
    sessionPresent: true,
    signedOutReason: null,
    signOutNotice: "none",
    signingOut: false,
    error: null,
    loginAvailable: true,
    revision: 3,
    walletEpoch: 1,
    ...overrides,
  };
}

function signedOut(overrides: Partial<UserSessionSnapshot> = {}): UserSessionSnapshot {
  return snapshotOf({ status: "signed-out", sessionPresent: false, userId: null, ...overrides });
}

let latest: UserSessionState | null = null;

function Probe({ account }: { account: SavedAccount | undefined }) {
  const state = useUserSession(account);
  // 只在 effect 里发布：render 期间不得改外部变量（react-hooks/globals）。
  useEffect(() => {
    latest = state;
  }, [state]);
  return createElement("Text", null, "ok");
}

async function readState(account: SavedAccount | undefined): Promise<UserSessionState> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  // 真 `@sigla/users` 的 `useUserSession` 读假会话：快照即时取 `mocks.snapshot`（与壳 `mobileUserSession` 替身同一份）。
  const runtime = createTestUserRuntime({ session: { snapshot: () => mocks.snapshot } });
  await act(async () =>
    renderer.render(
      createElement(TestUserRuntimeProvider, { runtime }, createElement(Probe, { account })),
    ),
  );
  const state = latest;
  await act(async () => renderer.unmount());
  return state!;
}

beforeEach(() => {
  mocks.snapshot = snapshotOf();
  mocks.login.mockReset().mockResolvedValue(undefined);
  mocks.capable = true;
  mocks.active = { address: WALLET };
});

describe("Bot 会话门面（统一到 users controller）", () => {
  it("已建立 ⇒ 只投影非 secret scope 元数据；能力随 controller 快照", async () => {
    const state = await readState(ACCOUNT);

    expect(state.session).toMatchObject({
      apiOrigin: "https://api.testnet.sigla.pro",
      walletAddress: WALLET,
      userId: USER,
      revision: 3,
      walletEpoch: 1,
    });
    expect(Object.keys(state.session ?? {})).not.toContain("accessToken");
    expect(state.nativeLoginAvailability).toBe("ready");
    expect(state.isSigningIn).toBe(false);
  });

  it("恢复中 / 读存储失败 ⇒ undefined（显示加载，不误判未登录）", async () => {
    mocks.snapshot = snapshotOf({ status: "restoring", sessionPresent: false, userId: null });
    expect((await readState(ACCOUNT)).session).toBeUndefined();

    mocks.snapshot = snapshotOf({
      status: "session-error",
      sessionPresent: false,
      userId: null,
    });
    const failed = await readState(ACCOUNT);
    expect(failed.session).toBeUndefined();
    expect(failed.sessionFailed).toBe(true);
    // 观察账户 / 未登录不读会话，别处的失败不算它的
    expect((await readState(undefined)).sessionFailed).toBe(false);
  });

  it("有账户但控制器还没绑定 ⇒ undefined：不能当登出，否则冷启动会清掉本地副本和首页快照", async () => {
    mocks.snapshot = signedOut({ status: "idle" });
    expect((await readState(ACCOUNT)).session).toBeUndefined();
    expect((await readState(undefined)).session).toBeNull();
  });

  it("未登录 / 签发中 ⇒ null；签发中标记 isSigningIn；不可签账户恒 null", async () => {
    mocks.snapshot = signedOut();
    expect((await readState(ACCOUNT)).session).toBeNull();

    mocks.snapshot = signedOut({ status: "authorizing" });
    const authorizing = await readState(ACCOUNT);
    expect(authorizing.session).toBeNull();
    expect(authorizing.isSigningIn).toBe(true);

    mocks.snapshot = snapshotOf();
    expect((await readState(undefined)).session).toBeNull();
  });

  it("会话绑在别的钱包（桥接滞后）⇒ undefined，不拿 A 的会话当 B", async () => {
    const otherAccount = {
      address: OTHER_WALLET,
      source: { kind: "localSeed" },
    } as unknown as SavedAccount;
    expect((await readState(otherAccount)).session).toBeUndefined();
  });

  it("明确失效的提示原因：只投影本账户的 expired / compromised，其余为 null", async () => {
    mocks.snapshot = signedOut({ signedOutReason: "expired" });
    expect((await readState(ACCOUNT)).signedOutNotice).toBe("expired");

    mocks.snapshot = signedOut({ signedOutReason: "compromised" });
    expect((await readState(ACCOUNT)).signedOutNotice).toBe("compromised");

    for (const reason of ["invalid", "explicit", null] as const) {
      mocks.snapshot = signedOut({ signedOutReason: reason });
      expect((await readState(ACCOUNT)).signedOutNotice).toBeNull();
    }

    // 失效的是别的钱包 / 本屏没有可签账户：不提示
    mocks.snapshot = signedOut({ signedOutReason: "expired", walletAddress: OTHER_WALLET });
    expect((await readState(ACCOUNT)).signedOutNotice).toBeNull();
    expect((await readState(undefined)).signedOutNotice).toBeNull();
  });

  it("原生登录能力：iOS testnet 才 ready；iOS mainnet 记 network，Android 记 platform", async () => {
    mocks.snapshot = signedOut();

    const ready = await readState(ACCOUNT);
    expect(ready.nativeLoginAvailability).toBe("ready");

    mocks.capable = false;
    const mainnet = await readState(ACCOUNT);
    expect(mainnet.nativeLoginAvailability).toBe("network");
    await expect(mainnet.signIn()).resolves.toBeUndefined();
    expect(mocks.login).not.toHaveBeenCalled();

    mocks.snapshot = signedOut({ loginAvailable: false });
    expect((await readState(ACCOUNT)).nativeLoginAvailability).toBe("platform");
  });

  it("登录：取消 ⇒ 静默 resolve；真实失败 ⇒ SignInFailed（提示一次）", async () => {
    mocks.snapshot = signedOut();
    const state = await readState(ACCOUNT);

    mocks.login.mockImplementation(async () => {
      // 取消：快照仍 signed-out / error null，但已提交过一次（新对象）。
      mocks.snapshot = signedOut({ revision: 4 });
    });
    await expect(state.signIn()).resolves.toBeUndefined();

    mocks.snapshot = signedOut();
    mocks.login.mockImplementation(async () => {
      mocks.snapshot = signedOut({ error: "signer" });
    });
    await expect(state.signIn()).rejects.toBeInstanceOf(SignInFailed);
  });

  it("旧闭包：controller 已 bind 到 B、React 还没重渲染 ⇒ 不替 B 弹签名", async () => {
    mocks.snapshot = signedOut();
    const state = await readState(ACCOUNT);

    mocks.snapshot = signedOut({ walletAddress: OTHER_WALLET, revision: 4, walletEpoch: 2 });
    await expect(state.signIn()).resolves.toBeUndefined();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("活跃账户已切换、controller 尚未 bind ⇒ 不弹签名", async () => {
    mocks.snapshot = signedOut();
    const state = await readState(ACCOUNT);

    mocks.active = { address: OTHER_WALLET };
    await expect(state.signIn()).resolves.toBeUndefined();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("await 后变成别的身份 ready ⇒ 不算本次成功，也不误报失败", async () => {
    mocks.snapshot = signedOut();
    const state = await readState(ACCOUNT);
    mocks.login.mockImplementation(async () => {
      mocks.snapshot = snapshotOf({ walletAddress: OTHER_WALLET, revision: 4, walletEpoch: 2 });
    });

    await expect(state.signIn()).resolves.toBeUndefined();
  });

  it("controller 因状态守卫早退（未换快照）⇒ 不误报失败", async () => {
    mocks.snapshot = signedOut();
    const state = await readState(ACCOUNT);

    await expect(state.signIn()).resolves.toBeUndefined();
  });
});
