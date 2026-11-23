import { describe, expect, it, vi } from "vitest";

import { UserApiError } from "../../domain/userApiError";
import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  deferred,
  ORIGIN,
  SESSION_A,
  setup,
  TOKEN_2,
  waitStatus,
} from "./testing/userSessionControllerHarness";

// 收藏同步的凭据面（SIGLA-1709，ADR-0205「不借其他用户凭据同步」）：同步绑在发起时那条会话上。

const PAGE = { items: [], nextCursor: null };

describe("favoriteSyncApi：收藏读写绑在当前会话上", () => {
  it("没有会话 ⇒ 不给；有会话 ⇒ 用这条会话的 origin 与 token、按市场网络读写", async () => {
    const api = apiOf({
      readFavorites: vi.fn(() => Promise.resolve(PAGE)),
      syncFavorites: vi.fn(() => Promise.resolve({ results: [] })),
    });
    const { controller, store, apiForOrigin } = setup({ api });
    expect(controller.favoriteSyncApi("testnet")).toBeNull();

    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(SESSION_A.walletAddress);
    await waitStatus(controller, "ready");
    const sync = controller.favoriteSyncApi("testnet");
    const change = {
      id: crypto.randomUUID(),
      marketType: "perps" as const,
      marketKey: "BTC",
      selected: true,
      baseVersion: 0,
    };

    await expect(sync?.read("perps:BTC")).resolves.toEqual(PAGE);
    await expect(sync?.apply([change])).resolves.toEqual({ results: [] });
    expect(apiForOrigin).toHaveBeenCalledWith(ORIGIN);
    // 恢复时已用 refresh token 换出新 access（TOKEN_2），收藏请求带的是它。
    expect(api.readFavorites).toHaveBeenCalledWith(TOKEN_2, "testnet", "perps:BTC");
    expect(api.syncFavorites).toHaveBeenCalledWith(TOKEN_2, "testnet", [change]);
  });

  it("会话换了（切钱包 / 同钱包重新登录）：旧绑定不再发请求；在途结果迟到也不交出去", async () => {
    const late = deferred<typeof PAGE>();
    const api = apiOf({
      readFavorites: vi.fn(() => late.promise),
      syncFavorites: vi.fn(() => Promise.resolve({ results: [] })),
    });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    const stale = controller.favoriteSyncApi("testnet");
    const inFlight = stale?.read(null);

    // A → B → 同钱包 A 的新会话：身份 key 相同，但已不是发起时那条会话。
    controller.bindWallet(ADDRESS_B);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    late.resolve(PAGE);
    await expect(inFlight).rejects.toMatchObject({ code: "superseded" });
    await expect(stale?.apply([change("BTC")])).rejects.toMatchObject({ code: "superseded" });
    expect(api.syncFavorites).not.toHaveBeenCalled();
  });

  it("401：结束发起它的这条会话；旧会话的 401 晚到不动新会话", async () => {
    const unauthorized = () => new UserApiError("unauthorized", { status: 401 });
    const stale401 = deferred<typeof PAGE>();
    const api = apiOf({
      readFavorites: vi
        .fn()
        .mockImplementationOnce(() => stale401.promise)
        .mockImplementation(() => Promise.reject(unauthorized())),
    });
    const { controller, store } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    const old = controller.favoriteSyncApi("testnet")?.read(null);

    controller.bindWallet(ADDRESS_B);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    stale401.reject(unauthorized());
    await expect(old).rejects.toMatchObject({ kind: "unauthorized" });
    expect(controller.snapshot()).toMatchObject({ status: "ready", sessionPresent: true });

    await expect(controller.favoriteSyncApi("testnet")?.read(null)).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(controller.snapshot()).toMatchObject({
      sessionPresent: false,
      signedOutReason: "invalid",
    });
  });
});

function change(marketKey: string) {
  return {
    id: crypto.randomUUID(),
    marketType: "perps" as const,
    marketKey,
    selected: true,
    baseVersion: 0,
  };
}
