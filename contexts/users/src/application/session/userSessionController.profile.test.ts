import { describe, expect, it, vi } from "vitest";

import type { UserProfile } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import type { UserSessionRecord } from "../../domain/userSession";
import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  deferred,
  ORIGIN,
  pairOf,
  profileOf,
  REFRESH,
  REFRESH_2,
  SESSION_A,
  setup,
  storeOf,
  TOKEN,
  TOKEN_2,
  waitStatus,
} from "./testing/userSessionControllerHarness";

describe("资料读与明确失效", () => {
  it("readProfile 成功返回本人资料", async () => {
    const { controller, store } = setup();
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    await expect(controller.readProfile()).resolves.toMatchObject({ userId: "user-a" });
  });

  it("临时失败不清会话，由 React Query 保留旧资料", async () => {
    const api = apiOf({ getOwnProfile: vi.fn().mockRejectedValue(new UserApiError("network")) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await expect(controller.readProfile()).rejects.toMatchObject({ kind: "network" });
    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
    expect(store.removeIfTokenMatches).not.toHaveBeenCalled();
  });

  it("401 ⇒ 刷新后重试仍 401 ⇒ 清当前会话；后台条件删除只针对这条 refresh token", async () => {
    const api = apiOf({
      getFollowing: vi.fn(),
      followUser: vi.fn(),
      unfollowUser: vi.fn(),
      getBlock: vi.fn(),
      blockUser: vi.fn(),
      unblockUser: vi.fn(),
      getPublicProfile: vi.fn(),
      findPublicUser: vi.fn(),
      findPublicUserByAddress: vi.fn(),
      searchTraders: vi.fn(),
      listRecommendedTraders: vi.fn(),
      listFollows: vi.fn(),
      getOwnProfile: vi.fn().mockRejectedValue(new UserApiError("unauthorized", { status: 401 })),
    });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await expect(controller.readProfile()).rejects.toMatchObject({ kind: "unauthorized" });

    expect(api.getOwnProfile).toHaveBeenCalledTimes(2);
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "invalid",
      sessionPresent: false,
    });
    await vi.waitFor(() =>
      expect(store.removeIfTokenMatches).toHaveBeenCalledWith(
        { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
        REFRESH_2,
      ),
    );
  });

  it("本人响应身份错配 ⇒ 清当前会话并投影 sessionExpired（不能并成 failed）", async () => {
    const api = apiOf({
      getFollowing: vi.fn(),
      followUser: vi.fn(),
      unfollowUser: vi.fn(),
      getBlock: vi.fn(),
      blockUser: vi.fn(),
      unblockUser: vi.fn(),
      getPublicProfile: vi.fn(),
      findPublicUser: vi.fn(),
      findPublicUserByAddress: vi.fn(),
      searchTraders: vi.fn(),
      listRecommendedTraders: vi.fn(),
      listFollows: vi.fn(),
      getOwnProfile: vi
        .fn()
        .mockResolvedValue(profileOf({ walletAddress: ADDRESS_B, userId: "user-b" })),
    });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await expect(controller.readProfileForCheck()).resolves.toEqual({ status: "sessionExpired" });
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "invalid",
      sessionPresent: false,
    });
    await vi.waitFor(() =>
      expect(store.removeIfTokenMatches).toHaveBeenCalledWith(expect.anything(), REFRESH_2),
    );
  });

  it("本机 write 失败 ⇒ 撤销刚兑换的 token、不进 ready", async () => {
    const store = storeOf({
      read: vi.fn(async () => null),
      write: vi.fn(async () => {
        throw new Error("keychain locked");
      }),
    });
    const { controller, api } = setup({ store });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    await controller.login();

    expect(controller.snapshot()).toMatchObject({ status: "signed-out", sessionPresent: false });
    expect(controller.snapshot().error).toBe("storage");
    expect(api.revokeSession).toHaveBeenCalledWith(TOKEN);
  });

  it("旧 401 晚于新会话建立 ⇒ 不清新会话", async () => {
    const unauthorized = deferred<UserProfile>();
    const api = apiOf({ getOwnProfile: vi.fn(() => unauthorized.promise) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    const staleRead = controller.readProfile();

    await controller.signOut();
    controller.bindWallet(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    const removeCallsAfterNewSession = vi.mocked(store.removeIfTokenMatches).mock.calls.length;

    unauthorized.reject(new UserApiError("unauthorized", { status: 401 }));
    await expect(staleRead).rejects.toMatchObject({ kind: "unauthorized" });

    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
    expect(vi.mocked(store.removeIfTokenMatches).mock.calls.length).toBe(
      removeCallsAfterNewSession,
    );
  });

  it("旧 401 的清理还在排队时新 token 已保存 ⇒ 不删新 token", async () => {
    const removeGate = deferred<void>();
    let stored: UserSessionRecord | null = SESSION_A;
    const removeIfTokenMatches = vi.fn(async (_target, accessToken: string) => {
      await removeGate.promise;
      if (stored?.refreshToken !== accessToken) return false;
      stored = null;
      return true;
    });
    const store = storeOf({
      read: async () => stored,
      write: async (_target, session) => {
        stored = session;
      },
      removeIfTokenMatches,
    });
    const staleProfile = deferred<UserProfile>();
    const api = apiOf({
      getFollowing: vi.fn(),
      followUser: vi.fn(),
      unfollowUser: vi.fn(),
      getBlock: vi.fn(),
      blockUser: vi.fn(),
      unblockUser: vi.fn(),
      getPublicProfile: vi.fn(),
      findPublicUser: vi.fn(),
      findPublicUserByAddress: vi.fn(),
      searchTraders: vi.fn(),
      listRecommendedTraders: vi.fn(),
      listFollows: vi.fn(),
      getOwnProfile: vi
        .fn()
        .mockImplementationOnce(() => staleProfile.promise)
        .mockResolvedValue(profileOf()),
      createSession: async () => pairOf(TOKEN, REFRESH),
      // 恢复时刷新成功；旧请求 401 后那次刷新也被服务端拒（会话已失效）。
      refreshSession: vi
        .fn()
        .mockResolvedValueOnce(pairOf(TOKEN_2, REFRESH_2))
        .mockRejectedValue(new UserApiError("unauthorized", { status: 401 })),
    });
    const { controller } = setup({ api, store });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    const staleRead = controller.readProfile();

    staleProfile.reject(new UserApiError("unauthorized", { status: 401 }));
    await expect(staleRead).rejects.toMatchObject({ kind: "unauthorized" });
    await waitStatus(controller, "signed-out");
    await vi.waitFor(() =>
      expect(removeIfTokenMatches).toHaveBeenCalledWith(expect.anything(), REFRESH_2),
    );

    await controller.login();
    expect(controller.snapshot().sessionPresent).toBe(true);
    removeGate.resolve();
    await vi.waitFor(() => expect(removeIfTokenMatches.mock.results.length).toBeGreaterThan(0));

    expect(stored?.refreshToken).toBe(REFRESH);
    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
  });
});

describe("写契约（1632/1633）", () => {
  it("updateProfile 返回核验后的资料；superseded 不会无声成功", async () => {
    const update = deferred<UserProfile>();
    const api = apiOf({ updateOwnProfile: vi.fn(() => update.promise) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    const writing = controller.updateProfile({ displayName: "Alice" });
    await vi.waitFor(() => expect(api.updateOwnProfile).toHaveBeenCalledOnce());
    controller.bindWallet(ADDRESS_B);
    update.resolve(profileOf({ displayName: "Alice" }));

    await expect(writing).rejects.toMatchObject({ code: "superseded" });
  });

  it("setUsername 与占用查询在身份作用域内返回", async () => {
    const { controller, store } = setup();
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await expect(controller.setUsername("alice2")).resolves.toMatchObject({ username: "alice2" });
    await expect(controller.checkUsernameAvailability("alice2")).resolves.toEqual({
      username: "alice2",
      available: true,
    });
  });
});
