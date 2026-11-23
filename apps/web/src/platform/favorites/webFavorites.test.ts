import { afterEach, describe, expect, it, vi } from "vitest";

import { createLocalKeySetStore } from "@sigla/shared-kernel";
import type {
  FavoriteChange,
  FavoriteSyncApi,
  UserFavorite,
  UserSessionController,
  UserSessionSnapshot,
} from "@sigla/users";

import { createWebFavorites, type WebStringStorage } from "./webFavorites";

// Web 收藏装配（SIGLA-1709，ADR-0205）：游客 / 用户两种投影、显式导入、浏览器持久化、按会话补同步与身份隔离。

const ORIGIN = "https://api.testnet.sigla.pro";
const WALLET = { a: "0x" + "a".repeat(40), b: "0x" + "b".repeat(40) } as const;
const GUEST_KEY = "sigla-perp-favorites-v3";

function memoryStorage(): WebStringStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

/** 一个用户在云端的收藏 + 发往它的修改。 */
function cloud(items: UserFavorite[] = []) {
  const applied: FavoriteChange[] = [];
  let failing = false;
  const api: FavoriteSyncApi = {
    read: () =>
      failing
        ? Promise.reject(new TypeError("Failed to fetch"))
        : Promise.resolve({ items: [...items], nextCursor: null }),
    apply: (changes) => {
      if (failing) return Promise.reject(new TypeError("Failed to fetch"));
      applied.push(...changes);
      return Promise.resolve({
        results: changes.map((change) => {
          const item = {
            marketType: change.marketType,
            marketKey: change.marketKey,
            selected: change.selected,
            version: change.baseVersion + 1,
          };
          items = [...items.filter((value) => value.marketKey !== change.marketKey), item];
          return { id: change.id, status: "applied" as const, item };
        }),
      });
    },
  };
  return {
    api,
    applied,
    offline(value: boolean) {
      failing = value;
    },
  };
}

/** 扫码会话的替身：只暴露收藏装配用到的三个面。 */
function pairedSession() {
  const listeners = new Set<() => void>();
  const apis = new Map<string, FavoriteSyncApi>();
  let snapshot: UserSessionSnapshot = signedOut(0);
  let revision = 0;
  const session: Pick<UserSessionController, "snapshot" | "subscribe" | "favoriteSyncApi"> = {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    favoriteSyncApi: (network) => {
      expect(network).toBe("testnet");
      return snapshot.userId === null ? null : (apis.get(snapshot.userId) ?? null);
    },
  };
  const publish = (next: UserSessionSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  return {
    session,
    login(user: "a" | "b", api: FavoriteSyncApi) {
      apis.set(user, api);
      revision += 1;
      publish({
        ...signedOut(revision),
        status: "ready",
        sessionPresent: true,
        apiOrigin: ORIGIN,
        userId: user,
        walletAddress: WALLET[user],
      });
    },
    expire() {
      revision += 1;
      publish({ ...signedOut(revision), signedOutReason: "expired" });
    },
  };
}

function signedOut(revision: number): UserSessionSnapshot {
  return {
    status: "signed-out",
    walletAddress: null,
    apiOrigin: null,
    userId: null,
    sessionPresent: false,
    signedOutReason: null,
    signOutNotice: "none",
    signingOut: false,
    error: null,
    loginAvailable: false,
    revision,
    walletEpoch: revision,
  };
}

function setup(guestKeys: string[] = [], browser = memoryStorage(), onWriteFailed = vi.fn()) {
  const paired = pairedSession();
  const store = createLocalKeySetStore(GUEST_KEY);
  store.setState({ keys: guestKeys });
  const favorites = createWebFavorites({
    storage: browser,
    session: paired.session,
    network: () => "testnet",
    randomId: () => crypto.randomUUID(),
  });
  const binding = favorites.bind({
    markets: [{ marketType: "perps", storageKey: GUEST_KEY, store }],
    guestStorage: browser,
    onWriteFailed,
  });
  disposers.push(() => binding.dispose());
  const ready = () => vi.waitFor(() => expect(favorites.controller.snapshot().ready).toBe(true));
  return { browser, paired, store, favorites, binding, ready };
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

const btc = { marketType: "perps", marketKey: "BTC", selected: true, version: 1 } as const;

describe("Web 收藏装配", () => {
  it("未登录用本机集合；登录后显示该用户的云端集合；会话结束回到本机集合，本机集合不被用户投影写脏", async () => {
    const { paired, store, favorites, browser, ready } = setup(["ETH"]);
    expect(store.getState().keys).toEqual(["ETH"]);

    paired.login("a", cloud([btc]).api);
    await ready();
    await favorites.synchronize();
    expect(store.getState().keys).toEqual(["BTC"]);

    paired.expire();
    expect(store.getState().keys).toEqual(["ETH"]);
    expect(browser.map.get(GUEST_KEY)).toBeUndefined();
  });

  it("登录不自动归属本机收藏；明确导入只加本机已选项、保留云端已有，导入后补同步上传", async () => {
    const { paired, store, favorites, binding, ready } = setup(["ETH", "BTC"]);
    const a = cloud([btc]);
    paired.login("a", a.api);
    await ready();
    await favorites.synchronize();
    expect(store.getState().keys).toEqual(["BTC"]);

    await binding.importGuest();
    expect(store.getState().keys).toEqual(["BTC", "ETH"]);
    await favorites.synchronize();
    expect(a.applied).toMatchObject([{ marketKey: "ETH", selected: true, baseVersion: 0 }]);
    expect(favorites.controller.snapshot().pendingCount).toBe(0);

    paired.expire();
    expect(store.getState().keys).toEqual(["ETH", "BTC"]);
  });

  it("离线修改立即生效并存进浏览器；切到别的用户不带走、不借其凭据上传；回到原用户联网后补同步", async () => {
    const { paired, store, favorites, browser, ready } = setup();
    const a = cloud();
    const b = cloud();
    paired.login("a", a.api);
    await ready();
    a.offline(true);
    store.getState().toggle("SOL");
    expect(store.getState().keys).toEqual(["SOL"]);
    await vi.waitFor(() => expect(favorites.controller.snapshot().pendingCount).toBe(1));
    await expect(favorites.synchronize()).rejects.toThrow("Failed to fetch");
    expect(
      [...browser.map.keys()].filter((key) => key.startsWith("sigla:user-favorites:")),
    ).toHaveLength(1);

    paired.login("b", b.api);
    await ready();
    expect(store.getState().keys).toEqual([]);
    await favorites.synchronize();
    expect(b.applied).toEqual([]);

    // 同一用户 A 换了新会话：待同步修改还在，联网后用 A 的会话上传。
    paired.login("a", a.api);
    await ready();
    expect(store.getState().keys).toEqual(["SOL"]);
    a.offline(false);
    await favorites.synchronize();
    expect(a.applied).toMatchObject([{ marketKey: "SOL", selected: true }]);
    expect(favorites.controller.snapshot().pendingCount).toBe(0);
  });

  it("浏览器重开：从本机记录恢复该用户的待同步修改再补同步，同一操作只上传一次", async () => {
    const first = setup();
    const a = cloud();
    first.paired.login("a", a.api);
    await first.ready();
    a.offline(true);
    first.store.getState().toggle("SOL");
    await vi.waitFor(() => expect(first.favorites.controller.snapshot().pendingCount).toBe(1));
    first.binding.dispose();

    const reopened = setup([], first.browser);
    reopened.paired.login("a", a.api);
    await reopened.ready();
    expect(reopened.store.getState().keys).toEqual(["SOL"]);
    a.offline(false);
    await reopened.favorites.synchronize();
    await reopened.favorites.synchronize();
    expect(a.applied).toHaveLength(1);
    expect(reopened.favorites.controller.snapshot().pendingCount).toBe(0);
  });

  it("浏览器存储写不进去（禁用 / 配额满）：在操作处报失败、标记本机存储失败，不当作已保存", async () => {
    const browser = memoryStorage();
    const onWriteFailed = vi.fn();
    const { paired, store, favorites, ready } = setup(
      [],
      {
        ...browser,
        setItem: () => {
          throw new DOMException("quota", "QuotaExceededError");
        },
      },
      onWriteFailed,
    );
    paired.login("a", cloud().api);
    await ready();
    store.getState().toggle("BTC");
    await vi.waitFor(() => expect(onWriteFailed).toHaveBeenCalledTimes(1));
    expect(favorites.controller.snapshot().storageFailed).toBe(true);
    await expect(favorites.controller.setSelected("perps", "ETH", true)).rejects.toThrow(
      "Favorite storage unavailable",
    );
  });
});
