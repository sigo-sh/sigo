// SIGLA-1631/1632/1633 身份隔离：walletEpoch 归属与 login / signOut 生命周期。
//
// 覆盖：
// 1. `invalidated` 归属按 walletEpoch：当前 401 保留 sessionExpired，A→B→A 旧 401 不冒认；
// 2. 同钱包 signOut→login 的新会话 401 保留，旧 revision 不判 invalidated；
// 3. 正常 login / signOut 自身改变 revision，不被新 guard 误拒。
//
// controller 旧闭包 / 旧 revision 的拒绝与在途响应隔离见 `userSessionScope.test.tsx`；
// 共用夹具见 `./testing/userSessionScopeTestUtils`。
import { act, createElement, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  useCheckUsernameAvailability,
  useSetUsernameMutation,
  useUpdateUserProfileMutation,
  useUserProfile,
  useUserSession,
  useUserSessionActions,
  type UserProfile,
  type UserSessionStore,
} from "@sigla/users";
import { UserApiError, userFlowScopeOf, userProfileQueryKey } from "@sigla/users/shell";
import { userFlowScopeAfterRead } from "@sigla/users/testing";

import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  controllerOf,
  emptyCapture,
  mount,
  ORIGIN,
  profileOf,
  rejectionOf,
  storeOf,
  textOf,
  TOKEN_B,
} from "./testing/userSessionScopeTestUtils";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const captured = emptyCapture();

function ScopeProbe() {
  const read = useUserProfile();
  const actions = useUserSessionActions();
  const update = useUpdateUserProfileMutation();
  const setUsername = useSetUsernameMutation();
  const check = useCheckUsernameAvailability();
  const snapshot = useUserSession();
  useEffect(() => {
    captured.read = read;
    captured.actions = actions;
    captured.update = update;
    captured.setUsername = setUsername;
    captured.check = check;
  });
  return createElement("Text", null, `${snapshot.status}|${read.profile?.username ?? "-"}`);
}

beforeEach(() => {
  captured.read = null;
  captured.actions = null;
  captured.update = null;
  captured.setUsername = null;
  captured.check = null;
});

describe("身份隔离的 walletEpoch 归属与登录/退出生命周期", () => {
  it("invalidated 归属按 walletEpoch：当前 401 保留 sessionExpired，A→B→A 旧 401 不冒认", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const currentScope = userFlowScopeOf(controller.snapshot());

    api.getOwnProfile = vi.fn(async () => {
      throw new UserApiError("unauthorized");
    });
    await expect(controller.readProfile()).rejects.toBeInstanceOf(UserApiError);
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "invalid",
    });
    expect(userFlowScopeAfterRead(controller, currentScope)).toBe("invalidated");

    // A→B→A 后新 A 自己 401：旧 A1 的 scope 不能把这次 invalid 当成自己的。
    const api2 = apiOf();
    const controller2 = controllerOf(api2);
    controller2.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller2.snapshot().status).toBe("ready"));
    const oldScope = userFlowScopeOf(controller2.snapshot());
    controller2.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller2.snapshot().status).toBe("ready"));
    controller2.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller2.snapshot().status).toBe("ready"));
    expect(controller2.snapshot().walletEpoch).not.toBe(oldScope.walletEpoch);

    api2.getOwnProfile = vi.fn(async () => {
      throw new UserApiError("unauthorized");
    });
    await expect(controller2.readProfile()).rejects.toBeInstanceOf(UserApiError);
    expect(controller2.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "invalid",
    });
    expect(userFlowScopeAfterRead(controller2, oldScope)).toBe("changed");
  });

  it("同钱包 signOut→login→新会话 401：旧 revision 不判 invalidated，新会话 401 保留", async () => {
    const api = apiOf();
    const signer = {
      signLoginMessage: vi.fn(async () => `0x${"a".repeat(130)}` as `0x${string}`),
    };
    const controller = controllerOf(api, storeOf(), signer);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const oldScope = userFlowScopeOf(controller.snapshot());

    await controller.signOut();
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("signed-out"));
    await controller.login();
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const newScope = userFlowScopeOf(controller.snapshot());
    expect(newScope.walletEpoch).toBe(oldScope.walletEpoch);
    expect(newScope.revision).toBeGreaterThan(oldScope.revision + 1);

    api.getOwnProfile = vi.fn(async () => {
      throw new UserApiError("unauthorized");
    });
    await expect(controller.readProfile()).rejects.toBeInstanceOf(UserApiError);
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "invalid",
    });
    expect(userFlowScopeAfterRead(controller, oldScope)).toBe("changed");
    expect(userFlowScopeAfterRead(controller, newScope)).toBe("invalidated");
  });

  it("快速 A→B→A 在同一批 render：取消旧读不误杀新 A 已开始的新读", async () => {
    const deferred: Array<{
      resolve: (profile: UserProfile) => void;
      reject: (error: unknown) => void;
    }> = [];
    const api = apiOf();
    api.getOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((resolve, reject) => {
          deferred.push({ resolve, reject });
        }),
    );
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const { renderer, client } = await mount(controller, createElement(ScopeProbe), captured);
    await vi.waitFor(() => expect(deferred.length).toBe(1));

    // 同一 act 内完成 A→B→A：可能只 render 最终 A3，旧 A1 的读仍在途。
    await act(async () => {
      controller.bindWallet(ADDRESS_B);
      controller.bindWallet(ADDRESS_A);
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    await vi.waitFor(() => expect(deferred.length).toBeGreaterThanOrEqual(2));

    const calls = vi.mocked(api.getOwnProfile).mock.calls;
    await act(async () => {
      deferred.forEach((entry, index) => {
        const token = calls[index]?.[0];
        if (token === TOKEN_B) {
          entry.resolve(profileOf({ userId: "user-b", walletAddress: ADDRESS_B, username: "bob" }));
        } else if (index === 0) {
          entry.resolve(profileOf({ username: "old-a", displayName: "Old A" }));
        } else {
          entry.resolve(profileOf({ username: "new-a", displayName: "New A" }));
        }
      });
    });
    await vi.waitFor(() => expect(textOf(renderer.container)).toContain("new-a"));
    const key = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
    expect(client.getQueryData(key)).toMatchObject({ username: "new-a" });
  });

  it("旧 A login 在 controller 已 bind B 时不申请挑战、不弹签名", async () => {
    const api = apiOf();
    const store: UserSessionStore = {
      ...storeOf(),
      read: async () => null,
    };
    const signer = {
      signLoginMessage: vi.fn(async () => `0x${"a".repeat(130)}` as `0x${string}`),
    };
    const controller = controllerOf(api, store, signer);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("signed-out"));

    await mount(controller, createElement(ScopeProbe), captured);
    const oldActions = captured.actions;
    controller.bindWallet(ADDRESS_B);
    expect(controller.snapshot().walletAddress).toBe(ADDRESS_B);

    await expect(rejectionOf(oldActions?.login())).resolves.toMatchObject({
      code: "superseded",
    });
    expect(api.createLoginChallenge).not.toHaveBeenCalled();
    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });

  it("正常 login / signOut 自身改变 revision，不被新 guard 误拒", async () => {
    const api = apiOf();
    const store = storeOf();
    const signer = {
      signLoginMessage: vi.fn(async () => `0x${"a".repeat(130)}` as `0x${string}`),
    };
    const controller = controllerOf(api, store, signer);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const { client } = await mount(controller, createElement(ScopeProbe), captured);
    const key = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
    client.setQueryData(key, profileOf());

    await act(async () => {
      await captured.actions?.signOut();
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("signed-out"));
    await vi.waitFor(() => expect(client.getQueryData(key)).toBeUndefined());

    await act(async () => {
      await captured.actions?.login();
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    expect(controller.snapshot()).toMatchObject({ sessionPresent: true, walletAddress: ADDRESS_A });
    expect(api.createLoginChallenge).toHaveBeenCalledOnce();
    // 两次写：启动恢复时轮换出的 refresh token 写回一次（ADR-0249），登录落一次。
    expect(store.write).toHaveBeenCalledTimes(2);
  });
});
