// refresh token 重用判被盗（SIGLA-2065，ADR-0249 §2）：只经 controller 公开面观察。
import { describe, expect, it, vi } from "vitest";

import { UserApiError } from "../../domain/userApiError";
import {
  ADDRESS_A,
  apiOf,
  ORIGIN,
  pairOf,
  REFRESH,
  REFRESH_2,
  SESSION_A,
  setup,
  storeOf,
  TOKEN_2,
  waitStatus,
} from "./testing/userSessionControllerHarness";

const TARGET_A = { apiOrigin: ORIGIN, walletAddress: ADDRESS_A };
const REFRESH_3 = "T".repeat(43);
const TOKEN_3 = "D".repeat(43);
const unauthorized = () => new UserApiError("unauthorized", { status: 401 });
const compromised = () =>
  new UserApiError("unauthorized", { status: 401, serverCode: "SESSION_COMPROMISED" });

async function loggedIn(options: Parameters<typeof setup>[0] = {}) {
  const harness = setup(options);
  harness.controller.bindWallet(ADDRESS_A);
  await waitStatus(harness.controller, "signed-out");
  await harness.controller.login();
  expect(harness.controller.snapshot().status).toBe("ready");
  return harness;
}

describe("刷新收到 SESSION_COMPROMISED ⇒ signed-out(compromised)，本机凭据删除", () => {
  it("请求 401 后刷新判被盗", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(compromised()) });
    vi.mocked(api.getOwnProfile).mockRejectedValue(unauthorized());
    const { controller, store } = await loggedIn({ api });

    await expect(controller.readProfile()).rejects.toMatchObject({
      serverCode: "SESSION_COMPROMISED",
    });

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "compromised",
      sessionPresent: false,
    });
    await vi.waitFor(() =>
      expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH),
    );
  });

  it("重启恢复时刷新判被盗", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(compromised()) });
    const { controller, store, signer } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    expect(controller.snapshot()).toMatchObject({
      signedOutReason: "compromised",
      sessionPresent: false,
    });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH);
    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });

  it("会话外请求方被拒后刷新判被盗", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(compromised()) });
    const { controller, store } = await loggedIn({ api });

    await expect(controller.refreshAfterRejection()).resolves.toBe(false);

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "compromised",
    });
    await vi.waitFor(() =>
      expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH),
    );
  });
});

describe("不重放已被换掉的 refresh token", () => {
  it("迟到的拒绝再触发刷新时，出示的是最新一枚 refresh", async () => {
    const api = apiOf({
      refreshSession: vi
        .fn()
        .mockResolvedValueOnce(pairOf(TOKEN_2, REFRESH_2))
        .mockResolvedValueOnce(pairOf(TOKEN_3, REFRESH_3)),
    });
    const { controller } = await loggedIn({ api });

    await expect(controller.refreshAfterRejection()).resolves.toBe(true);
    // 一个在轮换前发出、轮换后才回来的 401：再刷新一次，但用的是刚换到手的 REFRESH_2。
    await expect(controller.refreshAfterRejection()).resolves.toBe(true);

    expect(vi.mocked(api.refreshSession).mock.calls.map(([token]) => token)).toEqual([
      REFRESH,
      REFRESH_2,
    ]);
  });

  it("轮换结果写回存储失败 ⇒ 删掉本机那枚已被换掉的 refresh，本次运行照常可用；下次轮换再写回", async () => {
    const api = apiOf({
      refreshSession: vi
        .fn()
        .mockResolvedValueOnce(pairOf(TOKEN_2, REFRESH_2))
        .mockResolvedValueOnce(pairOf(TOKEN_3, REFRESH_3)),
    });
    const store = storeOf();
    const { controller } = await loggedIn({ api, store });
    vi.mocked(store.write).mockRejectedValueOnce(new Error("keychain locked"));

    await expect(controller.refreshAfterRejection()).resolves.toBe(true);

    // 留着旧 refresh，冷启动（超过 60 秒）重放它会被判被盗：宁可下次重启要求重新登录。
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH);
    await expect(controller.readAccessToken()).resolves.toBe(TOKEN_2);
    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });

    await expect(controller.refreshAfterRejection()).resolves.toBe(true);
    expect(store.write).toHaveBeenLastCalledWith(
      TARGET_A,
      expect.objectContaining({ refreshToken: REFRESH_3 }),
    );
  });
});
