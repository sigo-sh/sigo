// 接线测（ADR-0051 集成层，SIGLA-715）：真 `QueryClient` + 真 `persistQueryClientSave/Restore`
// + 真 `createMobileQueryPersister`（只把 KV 底座换成内存 Map），验的是「策略 + 介质 + 上游
// 编排」合起来真的落在预期行为上，而不是 `shouldDehydrateQuery` 这个纯函数自己对。
//
// ⚠️ 必须开 fake timers：持久化器是尾沿节流写（1s 窗口），真等一遍每条用例都要多一秒。
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from "@tanstack/react-query-persist-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createMobileQueryPersister,
  type MobileQueryPersisterStorage,
} from "./mobileQueryPersister";
import { mobileQueryDefaults } from "./queryDefaults";
import {
  buildQueryPersistBuster,
  QUERY_PERSIST_MAX_AGE_MS,
  QUERY_PERSIST_STORAGE_KEY,
  shouldDehydrateMutation,
  shouldDehydrateQuery,
} from "./queryPersistPolicy";

const VALIDATORS_KEY = ["staking", "validators"] as const;
const ACCOUNT_KEY = ["portfolio", "history", "0xabc"] as const;
/** 一条明显是「钱」的载荷：断言它没出现在落盘串里，比断言 key 没出现更抓得住真问题。 */
const ACCOUNT_BALANCE_DATA = { accountValue: "12345.67", withdrawable: "8000.00" };
const VALIDATORS_DATA = [{ name: "Hyper Foundation 1", stakeHype: "100" }];

// 走真的 buster 构造器而不是抄字面量：抄了的话，buster 格式一变这几条用例照绿，
// 而生产已经在拿一个不同形状的串判「换网了没」。
const APP_BUILD = { appVersion: "1.0.0", buildVersion: "1" } as const;
const BUSTER_TESTNET = buildQueryPersistBuster({ ...APP_BUILD, network: "testnet" });
const BUSTER_MAINNET = buildQueryPersistBuster({ ...APP_BUILD, network: "mainnet" });

/** 内存 KV 底座（= `expo-sqlite/kv-store` 在本测试里的替身），另开一个观察窗看原始落盘串。 */
function createMemoryStorage(): MobileQueryPersisterStorage & {
  readonly read: () => string | null;
} {
  const values = new Map<string, string>();
  return {
    getItem: (key) => Promise.resolve(values.get(key) ?? null),
    setItem: (key, value) => {
      values.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key) => {
      values.delete(key);
      return Promise.resolve();
    },
    read: () => values.get(QUERY_PERSIST_STORAGE_KEY) ?? null,
  };
}

const mountedClients: QueryClient[] = [];

function createClient(): QueryClient {
  const queryClient = new QueryClient({ defaultOptions: mobileQueryDefaults });
  queryClient.mount();
  mountedClients.push(queryClient);
  return queryClient;
}

const DEHYDRATE_OPTIONS = { shouldDehydrateQuery, shouldDehydrateMutation };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  mountedClients.splice(0).forEach((queryClient) => {
    queryClient.unmount();
    queryClient.clear();
  });
  vi.useRealTimers();
});

describe("落盘内容的分界", () => {
  it("🔒 白名单外的账户读不进落盘内容（连余额数字都不出现）", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const queryClient = createClient();
    queryClient.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    queryClient.setQueryData(ACCOUNT_KEY, ACCOUNT_BALANCE_DATA);

    await persistQueryClientSave({
      queryClient,
      persister,
      buster: BUSTER_TESTNET,
      dehydrateOptions: DEHYDRATE_OPTIONS,
    });
    await vi.advanceTimersByTimeAsync(2_000);

    const raw = storage.read();
    expect(raw).not.toBeNull();
    expect(raw).toContain("Hyper Foundation 1");
    expect(raw).not.toContain("12345.67");
    expect(raw).not.toContain("withdrawable");
    expect(raw).not.toContain("portfolio");
  });

  it("恢复后 cache 里只有白名单那条，账户读仍是空", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const source = createClient();
    source.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    source.setQueryData(ACCOUNT_KEY, ACCOUNT_BALANCE_DATA);
    await persistQueryClientSave({
      queryClient: source,
      persister,
      buster: BUSTER_TESTNET,
      dehydrateOptions: DEHYDRATE_OPTIONS,
    });
    await vi.advanceTimersByTimeAsync(2_000);

    const restored = createClient();
    await persistQueryClientRestore({
      queryClient: restored,
      persister,
      buster: BUSTER_TESTNET,
      maxAge: QUERY_PERSIST_MAX_AGE_MS,
    });

    expect(restored.getQueryData(VALIDATORS_KEY)).toEqual(VALIDATORS_DATA);
    // 冷启时 Portfolio 余额区拿到的是 undefined ⇒ 屏上是骨架，不是一份旧钱数。
    expect(restored.getQueryData(ACCOUNT_KEY)).toBeUndefined();
  });
});

describe("建出来即预读（isRestoring 门的等待不该是串行新增的）", () => {
  it("建 persister 时就发第一次读，`restoreClient()` 直接吃这一发", async () => {
    const storage = createMemoryStorage();
    const getItem = vi.spyOn(storage, "getItem");

    const persister = createMobileQueryPersister(storage);
    // 还没人调 restoreClient，读已经发出去了。
    expect(getItem).toHaveBeenCalledTimes(1);

    await persister.restoreClient();
    // 预读被消费掉，没有第二次落到底座上。
    expect(getItem).toHaveBeenCalledTimes(1);
  });

  it("🔒 写过之后预读作废：先存后取拿到的是刚存的那份，不是建出来那一刻的旧值", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const source = createClient();
    source.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);

    await persistQueryClientSave({
      queryClient: source,
      persister,
      buster: BUSTER_TESTNET,
      dehydrateOptions: DEHYDRATE_OPTIONS,
    });
    await vi.advanceTimersByTimeAsync(2_000);

    const restored = createClient();
    await persistQueryClientRestore({
      queryClient: restored,
      persister,
      buster: BUSTER_TESTNET,
      maxAge: QUERY_PERSIST_MAX_AGE_MS,
    });

    expect(restored.getQueryData(VALIDATORS_KEY)).toEqual(VALIDATORS_DATA);
  });

  it("🔒 删过之后预读同样作废：`removeClient()` 之后取到的是空", async () => {
    const storage = createMemoryStorage();
    await storage.setItem(QUERY_PERSIST_STORAGE_KEY, JSON.stringify({ buster: "x", timestamp: 0 }));

    const persister = createMobileQueryPersister(storage);
    await persister.removeClient();

    await expect(persister.restoreClient()).resolves.toBeUndefined();
  });
});

describe("buster 与 maxAge", () => {
  it("🔒 换网后旧缓存读不到，且落盘那条被直接删掉（SIGLA-712）", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const source = createClient();
    source.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    await persistQueryClientSave({
      queryClient: source,
      persister,
      buster: BUSTER_TESTNET,
      dehydrateOptions: DEHYDRATE_OPTIONS,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(storage.read()).not.toBeNull();

    const restored = createClient();
    await persistQueryClientRestore({
      queryClient: restored,
      persister,
      buster: BUSTER_MAINNET,
      maxAge: QUERY_PERSIST_MAX_AGE_MS,
    });

    expect(restored.getQueryData(VALIDATORS_KEY)).toBeUndefined();
    expect(storage.read()).toBeNull();
  });

  it("超过 maxAge 的落盘同样整份作废", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const source = createClient();
    source.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    await persistQueryClientSave({
      queryClient: source,
      persister,
      buster: BUSTER_TESTNET,
      dehydrateOptions: DEHYDRATE_OPTIONS,
    });
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.advanceTimersByTimeAsync(QUERY_PERSIST_MAX_AGE_MS + 1_000);

    const restored = createClient();
    await persistQueryClientRestore({
      queryClient: restored,
      persister,
      buster: BUSTER_TESTNET,
      maxAge: QUERY_PERSIST_MAX_AGE_MS,
    });

    expect(restored.getQueryData(VALIDATORS_KEY)).toBeUndefined();
    expect(storage.read()).toBeNull();
  });
});

describe("恢复之后仍然重取", () => {
  it("🔒 恢复只负责首帧，新鲜度仍由 background refetch 保证", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const source = createClient();
    source.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    await persistQueryClientSave({
      queryClient: source,
      persister,
      buster: BUSTER_TESTNET,
      dehydrateOptions: DEHYDRATE_OPTIONS,
    });
    await vi.advanceTimersByTimeAsync(2_000);

    const restored = createClient();
    await persistQueryClientRestore({
      queryClient: restored,
      persister,
      buster: BUSTER_TESTNET,
      maxAge: QUERY_PERSIST_MAX_AGE_MS,
    });

    const fresh = [{ name: "Hyper Foundation 1", stakeHype: "999" }];
    const queryFn = vi.fn().mockResolvedValue(fresh);
    const observer = new QueryObserver(restored, { queryKey: VALIDATORS_KEY, queryFn });

    // 订阅那一刻就有内容可画（= 冷启不再是空骨架），且这一帧标着「正在更新」。
    const firstResult = observer.getCurrentResult();
    expect(firstResult.data).toEqual(VALIDATORS_DATA);

    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(queryFn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(observer.getCurrentResult().data).toEqual(fresh);
    unsubscribe();
  });
});

describe("白名单条目没变就不重写（SIGLA-749：universe 进白名单后落盘 ~700KB）", () => {
  it("🔴 白名单外的读每秒在动，落盘内容不变 ⇒ 不重复写；白名单条目刷新 ⇒ 再写一次", async () => {
    const storage = createMemoryStorage();
    const setItem = vi.spyOn(storage, "setItem");
    const persister = createMobileQueryPersister(storage);
    const queryClient = createClient();
    const save = () =>
      persistQueryClientSave({
        queryClient,
        persister,
        buster: BUSTER_TESTNET,
        dehydrateOptions: DEHYDRATE_OPTIONS,
      });

    queryClient.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    await save();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(setItem).toHaveBeenCalledTimes(1);

    // 行情 / 账户读每秒变一次：每次都会触发一轮 persist，但白名单内容没变。
    for (let i = 0; i < 5; i += 1) {
      queryClient.setQueryData(ACCOUNT_KEY, { ...ACCOUNT_BALANCE_DATA, tick: i });
      await save();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(setItem).toHaveBeenCalledTimes(1);

    // 白名单条目真的刷新了（dataUpdatedAt 前进）⇒ 写一次。
    vi.setSystemTime(Date.now() + 60_000);
    queryClient.setQueryData(VALIDATORS_KEY, [...VALIDATORS_DATA]);
    await save();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(setItem).toHaveBeenCalledTimes(2);
  });

  it("removeClient 之后同一份内容会重新落盘（指纹随删除作废）", async () => {
    const storage = createMemoryStorage();
    const persister = createMobileQueryPersister(storage);
    const queryClient = createClient();
    queryClient.setQueryData(VALIDATORS_KEY, VALIDATORS_DATA);
    const save = () =>
      persistQueryClientSave({
        queryClient,
        persister,
        buster: BUSTER_TESTNET,
        dehydrateOptions: DEHYDRATE_OPTIONS,
      });

    await save();
    await vi.advanceTimersByTimeAsync(1_000);
    await persister.removeClient();
    expect(storage.read()).toBeNull();

    await save();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(storage.read()).not.toBeNull();
  });
});
