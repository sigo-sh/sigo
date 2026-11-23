import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserSessionRecord } from "@sigla/users";

import { echoRefreshSession } from "./testing/echoRefreshSession";
import {
  createSecureUserSessionStore,
  userSessionStorageKey,
  type UserSessionSecureStorageDriver,
} from "./userSessionStore";

const ORIGIN_TESTNET = "https://api.testnet.sigla.pro";
const ORIGIN_MAINNET = "https://api.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const OTHER_ADDRESS = "0x2222222222222222222222222222222222222222";
const TOKEN = "A".repeat(43);
const TOKEN_2 = "C".repeat(43);

function record(
  overrides: Partial<Pick<UserSessionRecord, "apiOrigin" | "userId" | "walletAddress">> & {
    readonly refreshToken?: string;
  } = {},
): UserSessionRecord {
  return {
    apiOrigin: ORIGIN_TESTNET,
    refreshToken: TOKEN,
    sessionExpiresAt: "2026-11-23T08:00:00.000Z",
    userId: "user-1",
    walletAddress: ADDRESS,
    ...overrides,
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function memoryDriver() {
  const items = new Map<string, string>();
  const driver: UserSessionSecureStorageDriver = {
    readItem: vi.fn(async (key) => items.get(key) ?? null),
    writeItem: vi.fn(async (key, value) => {
      items.set(key, value);
    }),
    deleteItem: vi.fn(async (key) => {
      items.delete(key);
    }),
  };
  return { driver, items };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("会话安全存储 key", () => {
  it("key 只用 SecureStore 允许的字符，且不含 token", () => {
    const key = userSessionStorageKey({ apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS });
    expect(key).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(key).not.toContain(TOKEN);
    expect(key).toContain(ADDRESS);
    expect(key).not.toContain("://");
  });

  it("环境与地址分别隔离", () => {
    const keys = new Set([
      userSessionStorageKey({ apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS }),
      userSessionStorageKey({ apiOrigin: ORIGIN_MAINNET, walletAddress: ADDRESS }),
      userSessionStorageKey({ apiOrigin: ORIGIN_TESTNET, walletAddress: OTHER_ADDRESS }),
    ]);
    expect(keys.size).toBe(3);
  });
});

describe("串行与条件删除", () => {
  it("写入 / 读回同一条会话", async () => {
    const { driver } = memoryDriver();
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record());
    await expect(store.read(target)).resolves.toEqual(record());
  });

  it("同 key 的 read 必须等前面 write 完成（读到新值）", async () => {
    const { driver, items } = memoryDriver();
    const writeGate = deferred();
    vi.mocked(driver.writeItem).mockImplementationOnce(async (key, value) => {
      await writeGate.promise;
      items.set(key, value);
    });
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };

    const writing = store.write(target, record());
    let readSettled = false;
    const reading = store.read(target).then((value) => {
      readSettled = true;
      return value;
    });
    await Promise.resolve();
    expect(readSettled).toBe(false);

    writeGate.resolve();
    await writing;
    await expect(reading).resolves.toEqual(record());
  });

  it("旧 token 的条件删除晚于新 token 保存 ⇒ 不删新 token", async () => {
    const { driver, items } = memoryDriver();
    const deleteGate = deferred();
    vi.mocked(driver.deleteItem).mockImplementationOnce(async (key) => {
      await deleteGate.promise;
      items.delete(key);
    });
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record());

    const removing = store.removeIfTokenMatches(target, TOKEN);
    const newRecord = record({ refreshToken: TOKEN_2 });
    const writing = store.write(target, newRecord);
    deleteGate.resolve();

    await expect(removing).resolves.toBe(true);
    await writing;
    await expect(store.read(target)).resolves.toEqual(newRecord);
  });

  it("值里的环境 / 地址与目标不符 ⇒ 拒绝并按空处理（不把别环境凭据交出去）", async () => {
    const { driver, items } = memoryDriver();
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    const key = userSessionStorageKey(target);
    items.set(
      key,
      JSON.stringify({
        v: 2,
        apiOrigin: ORIGIN_MAINNET,
        refreshToken: TOKEN,
        sessionExpiresAt: "2026-11-23T08:00:00.000Z",
        userId: "user-1",
        walletAddress: ADDRESS,
      }),
    );
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    await expect(store.read(target)).resolves.toBeNull();
    expect(items.size).toBe(0);
  });

  it("条件删除只删匹配 token：新 token 已保存时旧删除是空操作", async () => {
    const { driver } = memoryDriver();
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record({ refreshToken: TOKEN_2 }));

    await expect(store.removeIfTokenMatches(target, TOKEN)).resolves.toBe(false);
    await expect(store.read(target)).resolves.toMatchObject({ refreshToken: TOKEN_2 });
  });

  it("畸形记录清理与后续 write 串行：不会删掉刚写入的新记录", async () => {
    const { driver, items } = memoryDriver();
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    const key = userSessionStorageKey(target);
    items.set(key, "{not-json");
    const deleteGate = deferred();
    vi.mocked(driver.deleteItem).mockImplementationOnce(async (itemKey) => {
      await deleteGate.promise;
      items.delete(itemKey);
    });
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);

    const reading = store.read(target);
    const writing = store.write(target, record());
    deleteGate.resolve();

    await expect(reading).resolves.toBeNull();
    await writing;
    await expect(store.read(target)).resolves.toEqual(record());
  });

  it("钱包移除会排在在途 write 之后，最终不留下该 token", async () => {
    const { driver, items } = memoryDriver();
    const writeGate = deferred();
    vi.mocked(driver.writeItem).mockImplementationOnce(async (key, value) => {
      await writeGate.promise;
      items.set(key, value);
    });
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };

    const writing = store.write(target, record());
    const removing = store.removeAllForWallet(ADDRESS);
    writeGate.resolve();

    await writing;
    await expect(removing).resolves.toEqual([record()]);
    await expect(store.read(target)).resolves.toBeNull();
  });
});

describe("removeAllForWallet", () => {
  it("清该地址在所有已配置环境下的记录，并返回凭据供后台撤销", async () => {
    const { driver, items } = memoryDriver();
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET, ORIGIN_MAINNET]);
    await store.write({ apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS }, record());
    await store.write(
      { apiOrigin: ORIGIN_MAINNET, walletAddress: ADDRESS },
      record({ apiOrigin: ORIGIN_MAINNET }),
    );
    const other = record({ walletAddress: OTHER_ADDRESS });
    await store.write({ apiOrigin: ORIGIN_TESTNET, walletAddress: OTHER_ADDRESS }, other);

    const removed = await store.removeAllForWallet(ADDRESS);

    expect(removed.map((session) => session.apiOrigin).sort()).toEqual([
      ORIGIN_MAINNET,
      ORIGIN_TESTNET,
    ]);
    expect(items.size).toBe(1);
    await expect(
      store.read({ apiOrigin: ORIGIN_TESTNET, walletAddress: OTHER_ADDRESS }),
    ).resolves.toEqual(other);
  });

  it("本机删除失败 ⇒ 抛错（不能以远端撤销代替本机清理）", async () => {
    const { driver } = memoryDriver();
    vi.mocked(driver.deleteItem).mockRejectedValue(new Error("keychain locked"));
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET]);
    await expect(store.removeAllForWallet(ADDRESS)).rejects.toBeInstanceOf(AggregateError);
  });
});

function legacyOf() {
  return { deleteForWallet: vi.fn(async () => undefined) };
}

function apiStub() {
  return {
    createLoginChallenge: vi.fn(),
    createSession: vi.fn(),
    refreshSession: echoRefreshSession(record()),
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
    getOwnProfile: vi.fn(),
    updateOwnProfile: vi.fn(),
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    setOwnUsername: vi.fn(),
    checkUsernameAvailability: vi.fn(),
    revokeSession: vi.fn(async () => undefined),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
  };
}

describe("旧「网络 × 地址」会话键纳入本机退出边界（SIGLA-1631）", () => {
  it("条件删除成功 ⇒ canonical 与旧键都清", async () => {
    const { driver, items } = memoryDriver();
    const legacy = legacyOf();
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET], legacy);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record());

    await expect(store.removeIfTokenMatches(target, TOKEN)).resolves.toBe(true);

    expect(items.size).toBe(0);
    expect(legacy.deleteForWallet).toHaveBeenCalledExactlyOnceWith(ADDRESS);
  });

  it("旧键删除失败 ⇒ 抛错（退出必须能报 local-failed），不假装清理完成", async () => {
    const { driver, items } = memoryDriver();
    const legacy = legacyOf();
    legacy.deleteForWallet.mockRejectedValueOnce(new Error("legacy keychain locked"));
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET], legacy);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record());

    await expect(store.removeIfTokenMatches(target, TOKEN)).rejects.toThrow(
      "legacy keychain locked",
    );
    expect(items.size).toBe(0);
  });

  it("read / write 不扫旧键（普通恢复 / 登录不迁移、不删除）", async () => {
    const { driver } = memoryDriver();
    const legacy = legacyOf();
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET], legacy);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record());

    await expect(store.read(target)).resolves.toEqual(record());
    expect(legacy.deleteForWallet).not.toHaveBeenCalled();
  });

  it("removeAllForWallet 也删旧键；旧键失败计入聚合错误", async () => {
    const { driver } = memoryDriver();
    const legacy = legacyOf();
    legacy.deleteForWallet.mockRejectedValueOnce(new Error("legacy keychain locked"));
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET], legacy);

    await expect(store.removeAllForWallet(ADDRESS)).rejects.toBeInstanceOf(AggregateError);
    expect(legacy.deleteForWallet).toHaveBeenCalledExactlyOnceWith(ADDRESS);
  });
});

describe("生产边界：显式退出等得到旧键清理，并可重试（SIGLA-1631）", () => {
  const NOW = Date.parse("2026-10-24T08:00:00.000Z");

  it("旧键删除失败 ⇒ local-failed 且会话保留；重试成功 ⇒ signed-out 且旧键已清", async () => {
    const { driver, items } = memoryDriver();
    const legacy = legacyOf();
    legacy.deleteForWallet.mockRejectedValueOnce(new Error("legacy keychain locked"));
    const store = createSecureUserSessionStore(driver, [ORIGIN_TESTNET], legacy);
    const target = { apiOrigin: ORIGIN_TESTNET, walletAddress: ADDRESS };
    await store.write(target, record());
    const api = apiStub();
    const { createUserSessionController } = await import("@sigla/users/shell");
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store,
      signer: null,
      resolveApiOrigin: () => ORIGIN_TESTNET,
      now: () => NOW,
    });
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    // 普通恢复不碰旧键。
    expect(legacy.deleteForWallet).not.toHaveBeenCalled();

    await controller.signOut();

    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      signOutNotice: "local-failed",
      error: "storage",
      signingOut: false,
    });
    expect(items.size).toBe(0);

    await controller.signOut();

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      signedOutReason: "explicit",
      sessionPresent: false,
      signOutNotice: "none",
    });
    expect(items.size).toBe(0);
    expect(legacy.deleteForWallet).toHaveBeenCalledTimes(2);
    expect(api.revokeSession).toHaveBeenCalledExactlyOnceWith(TOKEN);
  });
});
