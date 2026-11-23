// 建号即登录编排（ADR-0362）：预授权 → （后台）等绑定 → 预授权登录；任何失败安静降级。
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  accountCreationSignInAvailable,
  signInAfterAccountCreation as start,
} from "./signInAfterAccountCreation";

/** 走完前台（预授权）+ 后台（登录）两段。 */
async function signInAfterAccountCreation(...args: Parameters<typeof start>): Promise<void> {
  await (
    await start(...args)
  ).done;
}

function notify() {
  for (const listener of [...state.listeners]) listener();
}

const ADDRESS = "0x00000000000000000000000000000000000000aa" as Address;

const state = vi.hoisted(() => ({
  confirmNewAccount: vi.fn<(address: string) => Promise<void>>(),
  discard: vi.fn<() => Promise<void>>(),
  hasPreauth: true,
  capability: true,
  hasSigner: true,
  snapshot: { walletAddress: "0x00000000000000000000000000000000000000aa", status: "signed-out" },
  login: vi.fn<(signal?: AbortSignal, options?: { quiet?: boolean }) => Promise<void>>(),
  listeners: new Set<() => void>(),
  slot: [] as (string | null)[],
}));

vi.mock("../../../modules/sigla-key-vault/src", () => ({
  SiglaKeyVault: {
    get signInPreauthorization() {
      return state.hasPreauth
        ? { confirmNewAccount: state.confirmNewAccount, discard: state.discard }
        : undefined;
    },
  },
}));
vi.mock("../user-session/nativeLoginSigner", () => ({
  withPreauthorizedLogin: async (master: string, run: () => Promise<unknown>) => {
    state.slot.push(master);
    try {
      return await run();
    } finally {
      state.slot.push(null);
    }
  },
}));
vi.mock("./mobileUserSession", () => ({
  mobileUserSession: {
    snapshot: () => state.snapshot,
    subscribe: (listener: () => void) => {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
    login: state.login,
  },
}));
vi.mock("./profileCapability", () => ({ isProfileCapabilityAvailable: () => state.capability }));
vi.mock("./userLoginSigner", () => ({
  get userLoginSigner() {
    return state.hasSigner ? {} : null;
  },
}));

beforeEach(() => {
  state.hasPreauth = true;
  state.capability = true;
  state.hasSigner = true;
  state.snapshot = { walletAddress: ADDRESS, status: "signed-out" };
  state.listeners.clear();
  state.slot = [];
  state.confirmNewAccount.mockReset().mockResolvedValue(undefined);
  state.discard.mockReset().mockResolvedValue(undefined);
  state.login.mockReset().mockResolvedValue(undefined);
});

describe("accountCreationSignInAvailable", () => {
  it.each([
    ["缺原生预授权（Android）", () => (state.hasPreauth = false)],
    ["本网络未开放", () => (state.capability = false)],
    ["构建没接登录签名", () => (state.hasSigner = false)],
  ])("%s ⇒ 不可用", (_name, off) => {
    expect(accountCreationSignInAvailable()).toBe(true);
    off();
    expect(accountCreationSignInAvailable()).toBe(false);
  });
});

describe("signInAfterAccountCreation", () => {
  it("confirm：先换预授权，再在预授权槽位内登录一次，最后清掉暂存", async () => {
    await signInAfterAccountCreation(ADDRESS, "confirm");

    expect(state.confirmNewAccount).toHaveBeenCalledExactlyOnceWith(ADDRESS);
    expect(state.login).toHaveBeenCalledTimes(1);
    // quiet：失败不在会话里留 error（Profile 不出错误横幅）
    expect(state.login.mock.calls[0]?.[1]).toEqual({ quiet: true });
    expect(state.slot).toEqual([ADDRESS, null]);
    expect(state.discard).toHaveBeenCalledTimes(1);
  });

  it("granted：派生入口的确认已发生，不再弹确认面，直接登录", async () => {
    await signInAfterAccountCreation(ADDRESS, "granted");

    expect(state.confirmNewAccount).not.toHaveBeenCalled();
    expect(state.login).toHaveBeenCalledTimes(1);
  });

  it("用户在建号确认面取消 ⇒ 安静返回，不登录（Chats 门兜底）", async () => {
    state.confirmNewAccount.mockRejectedValue(new Error("ERR_VAULT_USER_CANCELED"));

    await expect(signInAfterAccountCreation(ADDRESS, "confirm")).resolves.toBeUndefined();

    expect(state.login).not.toHaveBeenCalled();
    expect(state.discard).toHaveBeenCalledTimes(1);
  });

  it("登录抛错（断网 / 预授权被拒）⇒ 不抛、不重试", async () => {
    state.login.mockRejectedValue(new Error("network"));

    await expect(signInAfterAccountCreation(ADDRESS, "granted")).resolves.toBeUndefined();

    expect(state.login).toHaveBeenCalledTimes(1);
    expect(state.discard).toHaveBeenCalledTimes(1);
  });

  it("本平台 / 网络未开放 ⇒ 什么都不做（不亮确认面）", async () => {
    state.capability = false;

    await signInAfterAccountCreation(ADDRESS, "confirm");

    expect(state.confirmNewAccount).not.toHaveBeenCalled();
    expect(state.login).not.toHaveBeenCalled();
    // 早退也清掉可能已签发的预授权
    expect(state.discard).toHaveBeenCalledTimes(1);
  });

  it("前台只等预授权：登录还在路上时已返回（导航不被挡）", async () => {
    state.login.mockReturnValue(new Promise(() => undefined));

    const handle = await start(ADDRESS, "confirm");

    expect(state.confirmNewAccount).toHaveBeenCalledTimes(1);
    let settled = false;
    void handle.done.then(() => (settled = true));
    await Promise.resolve();
    expect(state.login).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
  });

  it("登录途中切到别的账户 ⇒ 中止登录并放弃预授权", async () => {
    let signal: AbortSignal | undefined;
    state.login.mockImplementation(
      (s) =>
        new Promise<void>((resolve) => {
          signal = s;
          s?.addEventListener("abort", () => resolve());
        }),
    );
    const handle = await start(ADDRESS, "granted");
    await vi.waitFor(() => expect(state.login).toHaveBeenCalledTimes(1));
    expect(state.discard).not.toHaveBeenCalled();

    state.snapshot = {
      walletAddress: "0x00000000000000000000000000000000000000bb",
      status: "restoring",
    };
    notify();
    await handle.done;

    expect(signal?.aborted).toBe(true);
    expect(state.discard).toHaveBeenCalledTimes(1);
  });

  it("新账户还没绑上时控制器仍挂着旧账户 ⇒ 不算切走，等绑上再登录", async () => {
    state.snapshot = {
      walletAddress: "0x00000000000000000000000000000000000000bb",
      status: "ready",
    };
    const handle = await start(ADDRESS, "granted");
    notify();

    state.snapshot = { walletAddress: ADDRESS, status: "signed-out" };
    notify();
    await handle.done;

    expect(state.login).toHaveBeenCalledTimes(1);
    expect(state.login.mock.calls[0]?.[0]?.aborted).toBe(false);
  });

  it("控制器已绑到别的地址 / 已有会话 ⇒ 不登录", async () => {
    vi.useFakeTimers();
    state.snapshot = { walletAddress: ADDRESS, status: "ready" };
    await signInAfterAccountCreation(ADDRESS, "granted");
    expect(state.login).not.toHaveBeenCalled();

    state.snapshot = {
      walletAddress: "0x00000000000000000000000000000000000000bb",
      status: "signed-out",
    };
    const pending = signInAfterAccountCreation(ADDRESS, "granted");
    await vi.advanceTimersByTimeAsync(5_000);
    await pending;
    expect(state.login).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("控制器还在恢复：等它落到 signed-out 再登录", async () => {
    state.snapshot = { walletAddress: ADDRESS, status: "restoring" };
    const pending = signInAfterAccountCreation(ADDRESS, "granted");
    await Promise.resolve();
    expect(state.login).not.toHaveBeenCalled();

    state.snapshot = { walletAddress: ADDRESS, status: "signed-out" };
    notify();
    await pending;

    expect(state.login).toHaveBeenCalledTimes(1);
  });
});
