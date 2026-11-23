// mobile 用户会话闲置过期（SIGLA-2066，ADR-0249）：只经 controller 公开面观察。
import { describe, expect, it, vi } from "vitest";

import { UserApiError } from "../../domain/userApiError";
import {
  ADDRESS_A,
  apiOf,
  HOUR,
  NOW,
  ORIGIN,
  pairOf,
  REFRESH,
  REFRESH_2,
  SESSION_A,
  setup,
  TOKEN_2,
  waitStatus,
} from "./testing/userSessionControllerHarness";

const DAY = 86_400_000;
const TARGET_A = { apiOrigin: ORIGIN, walletAddress: ADDRESS_A };
const sessionExpired = () =>
  new UserApiError("unauthorized", { status: 401, serverCode: "SESSION_EXPIRED" });

async function loggedIn(options: Parameters<typeof setup>[0] = {}) {
  const harness = setup(options);
  vi.mocked(harness.store.read).mockResolvedValue(null);
  harness.controller.bindWallet(ADDRESS_A);
  await waitStatus(harness.controller, "signed-out");
  await harness.controller.login();
  expect(harness.controller.snapshot().status).toBe("ready");
  return harness;
}

describe("恢复时本地已过期", () => {
  it("不发任何请求，直接 signed-out(expired) 并删除本机记录", async () => {
    const { controller, store, api, signer } = setup();
    vi.mocked(store.read).mockResolvedValue({
      ...SESSION_A,
      sessionExpiresAt: new Date(NOW).toISOString(),
    });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    expect(controller.snapshot()).toMatchObject({
      signedOutReason: "expired",
      sessionPresent: false,
    });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH);
    for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled();
    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });
});

describe("刷新收到 SESSION_EXPIRED ⇒ signed-out(expired)", () => {
  it("重启恢复时：清这条记录，不弹签名", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(sessionExpired()) });
    const { controller, store, signer } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    expect(controller.snapshot()).toMatchObject({
      signedOutReason: "expired",
      sessionPresent: false,
    });
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH);
    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });

  it("会话内 access 过期后刷新：会话结束、原因 expired，本机记录删除", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(sessionExpired()) });
    const { controller, store, advance } = await loggedIn({ api });
    advance(HOUR);

    await expect(controller.readAccessToken()).rejects.toMatchObject({ kind: "unauthorized" });

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "expired",
      sessionPresent: false,
    });
    await vi.waitFor(() =>
      expect(store.removeIfTokenMatches).toHaveBeenCalledWith(TARGET_A, REFRESH),
    );
  });

  it("会话外请求被拒后的刷新（refreshAfterRejection）同样进 expired", async () => {
    const api = apiOf({ refreshSession: vi.fn().mockRejectedValue(sessionExpired()) });
    const { controller } = await loggedIn({ api });

    await expect(controller.refreshAfterRejection()).resolves.toBe(false);

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "expired",
    });
  });
});

describe("本机记录的 sessionExpiresAt 随每次刷新更新", () => {
  it("刷新响应顺延了会话到期 ⇒ 写回的记录带新的 sessionExpiresAt", async () => {
    const extended = new Date(NOW + HOUR + 90 * DAY).toISOString();
    const api = apiOf({
      refreshSession: vi.fn().mockResolvedValue({
        ...pairOf(TOKEN_2, REFRESH_2, NOW + HOUR),
        sessionExpiresAt: extended,
      }),
    });
    const { controller, store, advance } = await loggedIn({ api });
    advance(HOUR);

    await expect(controller.readAccessToken()).resolves.toBe(TOKEN_2);

    expect(store.write).toHaveBeenLastCalledWith(TARGET_A, {
      ...SESSION_A,
      refreshToken: REFRESH_2,
      sessionExpiresAt: extended,
    });
  });
});
