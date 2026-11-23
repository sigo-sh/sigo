import { describe, expect, it, vi } from "vitest";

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

describe("退出", () => {
  it("本机清理失败 ⇒ 保留会话、不宣称退出、不发起远端撤销", async () => {
    const { controller, store, api } = setup();
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    vi.mocked(store.removeIfTokenMatches).mockRejectedValueOnce(new Error("keychain locked"));

    await controller.signOut();

    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      signOutNotice: "local-failed",
      signingOut: false,
    });
    expect(api.revokeSession).not.toHaveBeenCalled();
  });

  it("远端撤销永不返回 ⇒ 本机退出立即完成", async () => {
    const api = apiOf({ revokeSession: vi.fn(() => new Promise<void>(() => undefined)) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await controller.signOut();

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "explicit",
      sessionPresent: false,
      signingOut: false,
    });
  });

  it("远端撤销失败只在仍属同一次退出时提示；新会话建立后不再冒旧提示", async () => {
    const remote = deferred<void>();
    const api = apiOf({ revokeSession: vi.fn(() => remote.promise) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await controller.signOut();
    controller.bindWallet(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    remote.reject(new UserApiError("network"));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    expect(controller.snapshot().signOutNotice).toBe("none");
  });

  it("仍属同一次退出 ⇒ 远端失败提示撤销未确认", async () => {
    const remote = deferred<void>();
    const api = apiOf({ revokeSession: vi.fn(() => remote.promise) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await controller.signOut();
    remote.reject(new UserApiError("network"));

    await vi.waitFor(() => expect(controller.snapshot().signOutNotice).toBe("remote-unconfirmed"));
  });

  it("退出等待本机删除期间切到 B：旧 token 仍后台撤销；不碰 B、远端挂起不阻本机", async () => {
    const removal = deferred<boolean>();
    const remoteHangs = new Promise<void>(() => undefined);
    const REFRESH_B = "B".repeat(43);
    const api = apiOf({
      revokeSession: vi.fn(() => remoteHangs),
      // 恢复时各自换出自己的 access：A → TOKEN，B → TOKEN_2。
      refreshSession: vi.fn(async (refreshToken: string) =>
        refreshToken === REFRESH
          ? pairOf(TOKEN, REFRESH_2)
          : {
              ...pairOf(TOKEN_2, "T".repeat(43)),
              user: profileOf({ walletAddress: ADDRESS_B, userId: "user-b" }),
            },
      ),
    });
    const store = storeOf({
      read: vi.fn(async (target: { readonly walletAddress: string }): Promise<UserSessionRecord> =>
        target.walletAddress === ADDRESS_A
          ? SESSION_A
          : {
              apiOrigin: ORIGIN,
              sessionExpiresAt: SESSION_A.sessionExpiresAt,
              walletAddress: ADDRESS_B,
              userId: "user-b",
              refreshToken: REFRESH_B,
            },
      ),
      removeIfTokenMatches: vi.fn(() => removal.promise),
    });
    const cleared: string[] = [];
    const { controller } = setup({
      api,
      store,
      onSessionCleared: (identity) => cleared.push(identity.walletAddress),
    });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    const signingOut = controller.signOut();
    controller.bindWallet(ADDRESS_B);
    await waitStatus(controller, "ready");

    removal.resolve(true);
    // 远端永不返回也不阻塞本机退出流程。
    await expect(signingOut).resolves.toBeUndefined();

    expect(api.revokeSession).toHaveBeenCalledWith(TOKEN);
    expect(api.revokeSession).not.toHaveBeenCalledWith(TOKEN_2);
    expect(store.removeIfTokenMatches).toHaveBeenCalledExactlyOnceWith(
      { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
      REFRESH_2,
    );
    expect(cleared).toEqual([ADDRESS_A]);
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_B,
      userId: "user-b",
    });
  });

  it("forgetWallet 远端永不返回也立即完成本机清理", async () => {
    const api = apiOf({ revokeSession: vi.fn(() => new Promise<void>(() => undefined)) });
    const store = storeOf({ removeAllForWallet: vi.fn(async () => [SESSION_A]) });
    const { controller } = setup({ api, store });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    await controller.forgetWallet(ADDRESS_A);

    expect(controller.snapshot().status).toBe("idle");
    expect(store.removeAllForWallet).toHaveBeenCalledWith(ADDRESS_A);
    // 本机记录只有 refresh token：先换出 access 再撤销整条会话。
    await vi.waitFor(() => expect(api.revokeSession).toHaveBeenCalledWith(TOKEN_2));
  });
});
