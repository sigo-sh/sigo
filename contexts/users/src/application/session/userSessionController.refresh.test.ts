// access token 只在内存 + refresh token 轮换（SIGLA-2063，ADR-0249）：只经 controller 公开面观察。
import { describe, expect, it, vi } from "vitest";

import type { UserSessionResult } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  deferred,
  HOUR,
  NOW,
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

const unauthorized = () => new UserApiError("unauthorized", { status: 401 });
const TARGET_A = { apiOrigin: ORIGIN, walletAddress: ADDRESS_A };

async function loggedIn(options: Parameters<typeof setup>[0] = {}) {
  const harness = setup(options);
  vi.mocked(harness.store.read).mockResolvedValue(null);
  harness.controller.bindWallet(ADDRESS_A);
  await waitStatus(harness.controller, "signed-out");
  await harness.controller.login();
  expect(harness.controller.snapshot().status).toBe("ready");
  return harness;
}

describe("401 ⇒ 刷新一次 ⇒ 重试原请求一次", () => {
  it("access 被拒后用 refresh 换出新的一对，用新 access 重试成功，会话不掉", async () => {
    const api = apiOf();
    vi.mocked(api.getOwnProfile).mockRejectedValueOnce(unauthorized());
    const { controller, store } = await loggedIn({ api });

    await expect(controller.readProfile()).resolves.toMatchObject({ userId: "user-a" });

    expect(api.refreshSession).toHaveBeenCalledExactlyOnceWith(REFRESH);
    expect(vi.mocked(api.getOwnProfile).mock.calls.map(([token]) => token)).toEqual([
      TOKEN,
      TOKEN_2,
    ]);
    expect(store.write).toHaveBeenLastCalledWith(
      TARGET_A,
      expect.objectContaining({ refreshToken: REFRESH_2 }),
    );
    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });
  });

  it("刷新本身被拒 ⇒ 不再重试，会话按失效结束", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(unauthorized()) });
    vi.mocked(api.getOwnProfile).mockRejectedValue(unauthorized());
    const { controller, store } = await loggedIn({ api });

    await expect(controller.readProfile()).rejects.toMatchObject({ kind: "unauthorized" });

    expect(api.getOwnProfile).toHaveBeenCalledOnce();
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "invalid",
      sessionPresent: false,
    });
    await vi.waitFor(() =>
      expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH),
    );
  });

  it("access 过期（1 小时）后先刷新再发请求，不先吃一个 401", async () => {
    const { controller, api, advance } = await loggedIn();
    advance(HOUR);

    await controller.readProfile();

    expect(api.refreshSession).toHaveBeenCalledOnce();
    expect(api.getOwnProfile).toHaveBeenCalledExactlyOnceWith(TOKEN_2);
  });
});

describe("并发请求共用一次刷新", () => {
  it("access 过期时同时发出的请求只触发一次刷新", async () => {
    const refresh = deferred<UserSessionResult>();
    const api = apiOf({ refreshSession: vi.fn(() => refresh.promise) });
    const { controller, advance } = await loggedIn({ api });
    advance(HOUR);

    const reads = [
      controller.readProfile(),
      controller.setUsername("alice2"),
      controller.readProfile(),
    ];
    refresh.resolve(pairOf(TOKEN_2, REFRESH_2, NOW + HOUR));
    await Promise.all(reads);

    expect(api.refreshSession).toHaveBeenCalledOnce();
    expect(api.getOwnProfile).toHaveBeenCalledWith(TOKEN_2);
    expect(api.setOwnUsername).toHaveBeenCalledWith(TOKEN_2, "alice2");
  });

  it("同时被拒的请求只触发一次刷新；刷新后各自用新 access 重试", async () => {
    const api = apiOf();
    vi.mocked(api.getOwnProfile).mockImplementation(async (token) => {
      if (token === TOKEN) throw unauthorized();
      return profileOf();
    });
    const { controller } = await loggedIn({ api });

    await Promise.all([controller.readProfile(), controller.readProfile()]);

    expect(api.refreshSession).toHaveBeenCalledOnce();
    expect(
      vi.mocked(api.getOwnProfile).mock.calls.filter(([token]) => token === TOKEN_2),
    ).toHaveLength(2);
  });
});

describe("存储从不收到 access token", () => {
  it("登录、刷新、重启恢复写进存储的都只有 refresh token + 元数据", async () => {
    const api = apiOf();
    vi.mocked(api.getOwnProfile).mockRejectedValueOnce(unauthorized());
    const { controller, store } = await loggedIn({ api });
    await controller.readProfile();
    const restarted = setup({ api, store });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    restarted.controller.bindWallet(ADDRESS_A);
    await waitStatus(restarted.controller, "ready");

    const written = vi.mocked(store.write).mock.calls.map(([, record]) => record);
    expect(written.length).toBeGreaterThanOrEqual(3);
    for (const record of written) {
      expect(Object.keys(record).sort()).toEqual([
        "apiOrigin",
        "refreshToken",
        "sessionExpiresAt",
        "userId",
        "walletAddress",
      ]);
      expect(JSON.stringify(record)).not.toContain(TOKEN);
      expect(JSON.stringify(record)).not.toContain(TOKEN_2);
    }
  });
});

describe("刷新途中切换钱包", () => {
  it("轮换结果写回钱包 A 自己的记录、不撤销；不换上内存、不发布给钱包 B", async () => {
    const refresh = deferred<UserSessionResult>();
    const api = apiOf({ refreshSession: vi.fn(() => refresh.promise) });
    const { controller, store, advance } = await loggedIn({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    vi.mocked(store.write).mockClear();
    advance(HOUR);

    const reading = controller.readProfile();
    await vi.waitFor(() => expect(api.refreshSession).toHaveBeenCalledOnce());
    controller.bindWallet(ADDRESS_B);
    refresh.resolve(pairOf(TOKEN_2, REFRESH_2, NOW + HOUR));

    await expect(reading).rejects.toMatchObject({ code: "superseded" });
    expect(store.write).toHaveBeenCalledExactlyOnceWith(
      TARGET_A,
      expect.objectContaining({ refreshToken: REFRESH_2, walletAddress: ADDRESS_A }),
    );
    expect(api.getOwnProfile).not.toHaveBeenCalled();
    expect(api.revokeSession).not.toHaveBeenCalled();
    expect(controller.snapshot()).toMatchObject({ walletAddress: ADDRESS_B, userId: null });
  });

  it("钱包 A 的记录已被删（退出 / 失效）⇒ 丢弃这一对，不复活已删的会话", async () => {
    const refresh = deferred<UserSessionResult>();
    const api = apiOf({ refreshSession: vi.fn(() => refresh.promise) });
    const { controller, store, advance } = await loggedIn({ api });
    vi.mocked(store.read).mockResolvedValue(null);
    vi.mocked(store.write).mockClear();
    advance(HOUR);

    const reading = controller.readProfile();
    await vi.waitFor(() => expect(api.refreshSession).toHaveBeenCalledOnce());
    controller.bindWallet(ADDRESS_B);
    refresh.resolve(pairOf(TOKEN_2, REFRESH_2, NOW + HOUR));

    await expect(reading).rejects.toMatchObject({ code: "superseded" });
    expect(store.write).not.toHaveBeenCalled();
    expect(api.revokeSession).not.toHaveBeenCalled();
  });

  it("重启恢复途中切走：新的一对写回发起钱包的记录、不撤销，切回来直接用它恢复", async () => {
    const refresh = deferred<UserSessionResult>();
    const api = apiOf({ refreshSession: vi.fn(() => refresh.promise) });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockImplementation(async (target) =>
      target.walletAddress === ADDRESS_A ? SESSION_A : null,
    );
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(api.refreshSession).toHaveBeenCalledOnce());
    controller.bindWallet(ADDRESS_B);
    refresh.resolve(pairOf(TOKEN_2, REFRESH_2));
    await waitStatus(controller, "signed-out");

    await vi.waitFor(() =>
      expect(store.write).toHaveBeenCalledExactlyOnceWith(
        TARGET_A,
        expect.objectContaining({ refreshToken: REFRESH_2 }),
      ),
    );
    expect(api.revokeSession).not.toHaveBeenCalled();
    expect(controller.snapshot()).toMatchObject({ walletAddress: ADDRESS_B, userId: null });
  });
});

describe("重启恢复走 refresh", () => {
  it("用存储里的 refresh token 换出新的一对，新 refresh 写回存储；随后请求直接用新 access", async () => {
    const { controller, store, api } = setup();
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    expect(api.refreshSession).toHaveBeenCalledExactlyOnceWith(REFRESH);
    expect(store.write).toHaveBeenCalledExactlyOnceWith(TARGET_A, {
      ...SESSION_A,
      refreshToken: REFRESH_2,
    });
    await controller.readProfile();
    expect(api.getOwnProfile).toHaveBeenCalledExactlyOnceWith(TOKEN_2);
    expect(api.refreshSession).toHaveBeenCalledOnce();
  });

  it("refresh 被服务端拒 ⇒ 清这条记录、signed-out，不弹签名", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(unauthorized()) });
    const { controller, store, signer } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    expect(controller.snapshot()).toMatchObject({
      signedOutReason: "invalid",
      sessionPresent: false,
    });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH);
    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });

  it("离线（临时失败）⇒ 仍按本机记录恢复；联网后第一个请求再刷新", async () => {
    const api = apiOf({
      refreshSession: vi
        .fn()
        .mockRejectedValueOnce(new UserApiError("network"))
        .mockResolvedValue(pairOf(TOKEN_2, REFRESH_2)),
    });
    const { controller, store } = setup({ api, store: storeOf() });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    expect(store.write).not.toHaveBeenCalled();

    await controller.readProfile();

    expect(api.refreshSession).toHaveBeenCalledTimes(2);
    expect(api.getOwnProfile).toHaveBeenCalledExactlyOnceWith(TOKEN_2);
  });
});

describe("会话外请求方的取用口", () => {
  it("readAccessToken 给内存 access；过期则刷新", async () => {
    const { controller, advance } = await loggedIn();
    await expect(controller.readAccessToken()).resolves.toBe(TOKEN);
    advance(HOUR);
    await expect(controller.readAccessToken()).resolves.toBe(TOKEN_2);
  });

  it("refreshAfterRejection：刷新成功 ⇒ true；会话已失效 ⇒ 清会话并 false", async () => {
    const api = apiOf({
      refreshSession: vi
        .fn()
        .mockResolvedValueOnce(pairOf(TOKEN_2, REFRESH_2))
        .mockRejectedValue(unauthorized()),
    });
    const { controller } = await loggedIn({ api });

    await expect(controller.refreshAfterRejection()).resolves.toBe(true);
    await expect(controller.readAccessToken()).resolves.toBe(TOKEN_2);
    await expect(controller.refreshAfterRejection()).resolves.toBe(false);
    expect(controller.snapshot()).toMatchObject({ status: "signed-out", sessionPresent: false });
  });
});
