// SIGLA-1631/1632/1633 身份隔离：真实 React Query + controller 的旧 hook / 旧 ports 反证。
//
// 覆盖：
// 1. controller 已 bind B、React 尚未 render 的窗口：旧 A 的 read/refresh/actions/mutations
//    必须在 HTTP / 清存储 / 签名前拒绝；
// 2. A→B→A 同 wallet/userId 但新 revision：旧 A 同样拒绝，新 A 仍能正常读写；
// 3. 旧 A 的在途读晚成功不覆盖新 A 数据；旧 401 不清新会话。
//
// walletEpoch 归属与 login / signOut 生命周期见 `userSessionScopeLifecycle.test.tsx`；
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
} from "@sigla/users";
import { UserApiError, userProfileQueryKey } from "@sigla/users/shell";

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

describe("旧 hook / 旧 ports 的身份隔离（真实 query + controller）", () => {
  it("controller 已 bind B、React 未 render：旧 A 的读/动作/写全部在副作用前拒绝", async () => {
    const api = apiOf();
    const store = storeOf();
    const controller = controllerOf(api, store);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const { renderer } = await mount(controller, createElement(ScopeProbe), captured);
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("ready|alice"));
    const oldRead = captured.read;
    const oldActions = captured.actions;
    const oldUpdate = captured.update;
    const oldSetUsername = captured.setUsername;
    const oldCheck = captured.check;
    vi.mocked(api.getOwnProfile).mockClear();
    vi.mocked(api.updateOwnProfile).mockClear();
    vi.mocked(api.setOwnUsername).mockClear();
    vi.mocked(api.checkUsernameAvailability).mockClear();
    vi.mocked(api.createLoginChallenge).mockClear();
    vi.mocked(store.removeIfTokenMatches).mockClear();

    // 先不 flush React：旧 A 的闭包对象在 controller 已切 B 的窗口里被调用。
    controller.bindWallet(ADDRESS_B);
    expect(controller.snapshot().walletAddress).toBe(ADDRESS_B);

    await expect(rejectionOf(oldRead?.refresh())).resolves.toMatchObject({ code: "superseded" });
    await expect(rejectionOf(oldActions?.readCurrentProfile())).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldActions?.readCurrentProfileCheck())).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldActions?.retrySession())).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldActions?.signOut())).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(
      rejectionOf(oldUpdate?.mutateAsync({ displayName: "Bob" })),
    ).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldSetUsername?.mutateAsync("bob"))).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldCheck?.mutateAsync("bob"))).resolves.toMatchObject({
      code: "superseded",
    });

    // 等 B 自己的合法读完成；清掉它的调用后再确认旧 A 对象一个 HTTP 都没发。
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    vi.mocked(api.getOwnProfile).mockClear();
    await expect(rejectionOf(oldRead?.refresh())).resolves.toMatchObject({ code: "superseded" });
    await expect(
      rejectionOf(oldUpdate?.mutateAsync({ displayName: "Bob" })),
    ).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldSetUsername?.mutateAsync("bob"))).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldCheck?.mutateAsync("bob"))).resolves.toMatchObject({
      code: "superseded",
    });
    expect(api.getOwnProfile).not.toHaveBeenCalled();
    expect(api.updateOwnProfile).not.toHaveBeenCalled();
    expect(api.setOwnUsername).not.toHaveBeenCalled();
    expect(api.checkUsernameAvailability).not.toHaveBeenCalled();
    expect(api.createLoginChallenge).not.toHaveBeenCalled();
    expect(store.removeIfTokenMatches).not.toHaveBeenCalled();
  });

  it("A→B→A 同 wallet/userId 新 revision：旧 A 拒绝；flush 后新 A 仍能读/写正确 cache", async () => {
    const api = apiOf();
    const store = storeOf();
    const controller = controllerOf(api, store);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const oldRevision = controller.snapshot().revision;

    const { client } = await mount(controller, createElement(ScopeProbe), captured);
    const oldActions = captured.actions;
    const oldUpdate = captured.update;
    const oldSetUsername = captured.setUsername;
    vi.mocked(api.getOwnProfile).mockClear();
    vi.mocked(api.updateOwnProfile).mockClear();
    vi.mocked(api.setOwnUsername).mockClear();

    controller.bindWallet(ADDRESS_B);
    expect(controller.snapshot().walletAddress).toBe(ADDRESS_B);
    controller.bindWallet(ADDRESS_A);
    expect(controller.snapshot().walletAddress).toBe(ADDRESS_A);
    expect(controller.snapshot().revision).not.toBe(oldRevision);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    vi.mocked(api.getOwnProfile).mockClear();

    await expect(rejectionOf(oldActions?.readCurrentProfile())).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(
      rejectionOf(oldUpdate?.mutateAsync({ displayName: "Old A" })),
    ).resolves.toMatchObject({
      code: "superseded",
    });
    await expect(rejectionOf(oldSetUsername?.mutateAsync("olda"))).resolves.toMatchObject({
      code: "superseded",
    });
    expect(api.getOwnProfile).not.toHaveBeenCalled();
    expect(api.updateOwnProfile).not.toHaveBeenCalled();
    expect(api.setOwnUsername).not.toHaveBeenCalled();

    // flush 到新 A render：新 scope 必须仍能正常读 / 写。
    await act(async () => {
      await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    });
    await act(async () => {
      await expect(captured.actions?.readCurrentProfile()).resolves.toMatchObject({
        username: "alice",
      });
      await expect(captured.update?.mutateAsync({ displayName: "New A" })).resolves.toMatchObject({
        displayName: "New A",
      });
    });
    const key = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
    expect(client.getQueryData(key)).toMatchObject({ displayName: "New A" });
  });

  it("旧 A 在途读晚成功不覆盖 A→B→A 新会话资料", async () => {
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

    await act(async () => {
      controller.bindWallet(ADDRESS_B);
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    await act(async () => {
      controller.bindWallet(ADDRESS_A);
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    await vi.waitFor(() => expect(deferred.length).toBeGreaterThanOrEqual(2));
    // 旧 A1 的晚成功：不得发布成 A3 的资料。
    await act(async () => {
      deferred[0]?.resolve(profileOf({ username: "old-a", displayName: "Old A" }));
      deferred[1]?.resolve(
        profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
      );
      deferred[2]?.resolve(profileOf({ username: "new-a", displayName: "New A" }));
    });
    await vi.waitFor(() => expect(textOf(renderer.container)).toContain("new-a"));
    const key = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
    expect(client.getQueryData(key)).toMatchObject({ username: "new-a" });
    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
  });

  it("旧 A 在途 401 不失效 A→B→A 新会话，也不清新 A / B 缓存", async () => {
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
    const keyA = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
    const keyB = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS_B,
      userId: "user-b",
    });
    client.setQueryData(
      keyB,
      profileOf({ userId: "user-b", walletAddress: ADDRESS_B, username: "bob" }),
    );

    await act(async () => {
      controller.bindWallet(ADDRESS_B);
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    await act(async () => {
      controller.bindWallet(ADDRESS_A);
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    await vi.waitFor(() => expect(deferred.length).toBeGreaterThanOrEqual(3));

    await act(async () => {
      deferred[0]?.reject(new UserApiError("unauthorized"));
      deferred[1]?.resolve(
        profileOf({ userId: "user-b", walletAddress: ADDRESS_B, username: "bob" }),
      );
      deferred[2]?.resolve(profileOf({ username: "new-a", displayName: "New A" }));
    });
    await vi.waitFor(() => expect(textOf(renderer.container)).toContain("new-a"));
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_A,
      signedOutReason: null,
    });
    expect(client.getQueryData(keyA)).toMatchObject({ username: "new-a" });
    expect(client.getQueryData(keyB)).toMatchObject({ username: "bob" });
  });

  it("旧 A 的 readCurrentProfile 晚成功在 bind B 后不返回", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const { renderer } = await mount(controller, createElement(ScopeProbe), captured);
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("ready|alice"));
    const oldActions = captured.actions;

    let resolveRead: (profile: UserProfile) => void = () => undefined;
    api.getOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const lateSuccess = oldActions?.readCurrentProfile();
    await vi.waitFor(() => expect(api.getOwnProfile).toHaveBeenCalledOnce());
    controller.bindWallet(ADDRESS_B);
    await act(async () => {
      resolveRead(profileOf());
      await expect(lateSuccess).rejects.toMatchObject({ code: "superseded" });
    });
  });

  it("旧 A 的 readCurrentProfileCheck 晚 401 不投到 B", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const { renderer } = await mount(controller, createElement(ScopeProbe), captured);
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("ready|alice"));
    const oldActions = captured.actions;

    let rejectRead: (error: unknown) => void = () => undefined;
    api.getOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((_resolve, reject) => {
          rejectRead = reject;
        }),
    );
    const late401 = oldActions?.readCurrentProfileCheck();
    await vi.waitFor(() => expect(api.getOwnProfile).toHaveBeenCalledOnce());
    controller.bindWallet(ADDRESS_B);
    await act(async () => {
      rejectRead(new UserApiError("unauthorized"));
      await expect(late401).rejects.toMatchObject({ code: "superseded" });
    });
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_B,
      signedOutReason: null,
    });
  });
});
