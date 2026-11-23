import { describe, expect, it, vi } from "vitest";

import { bindLeaderboardPreferenceStorage } from "@sigla/leaderboard";
import { bindFundingComparisonPreferenceStorage } from "@sigla/perps";

import {
  createPrefetchedKvPreferenceStorage,
  mobilePreferenceStorage,
} from "./prefetchedKvPreferenceStorage";

const { kvValues } = vi.hoisted(() => ({
  kvValues: new Map([["sigla.leaderboard.window.v1", "week"]]),
}));

vi.mock("expo-sqlite/kv-store", () => ({
  Storage: {
    getItem: (key: string) => Promise.resolve(kvValues.get(key) ?? null),
    setItem: (key: string, value: string) => {
      kvValues.set(key, value);
      return Promise.resolve();
    },
  },
}));

const KEY = "sigla.vaults.performance-range.v1";

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function fakeStore(initial: Record<string, string> = {}) {
  const db = new Map(Object.entries(initial));
  return {
    db,
    getItem: vi.fn((key: string) => Promise.resolve(db.get(key) ?? null)),
    setItem: vi.fn((key: string, value: string) => {
      db.set(key, value);
      return Promise.resolve();
    }),
  };
}

describe("prefetchedKvPreferenceStorage（SIGLA-1050 / SIGLA-1056）", () => {
  it("Leaderboard / Funding Comparison 注入时经 preload 预取自己的键，重启后可恢复", async () => {
    const preload = vi.spyOn(mobilePreferenceStorage, "preload");
    bindLeaderboardPreferenceStorage(mobilePreferenceStorage);
    bindFundingComparisonPreferenceStorage(mobilePreferenceStorage);

    expect(preload).toHaveBeenCalledWith(
      expect.arrayContaining(["sigla.leaderboard.window.v1", "sigla.leaderboard.ordering.v1"]),
    );
    expect(preload).toHaveBeenCalledWith(
      expect.arrayContaining([
        "sigla.perps.funding-comparison.horizon.v1",
        "sigla.perps.funding-comparison.ordering.v1",
      ]),
    );
    await vi.waitFor(() =>
      expect(mobilePreferenceStorage.getItem("sigla.leaderboard.window.v1")).toBe("week"),
    );
    preload.mockRestore();
    bindLeaderboardPreferenceStorage(undefined);
  });
  it.each([
    ["sigla.vaults.sort.v1", '{"key":"apr","direction":"desc"}'],
    ["sigla.vaults.filters.v1", '["leading","deposited","others","closed"]'],
  ])("Mobile 启动 storage 写穿后，新启动经 preload 预取恢复 %s", async (key, value) => {
    mobilePreferenceStorage.setItem(key, value);

    vi.resetModules();
    const { mobilePreferenceStorage: restarted } = await import("./prefetchedKvPreferenceStorage");
    // context 的 `bind*PreferenceStorage` 注入时交出自己的键清单（键名不出 context）。
    restarted.preload([key]);

    expect(restarted).not.toBe(mobilePreferenceStorage);
    await vi.waitFor(() => expect(restarted.getItem(key)).toBe(value));
  });
  it("预取落地前读到 null，落地后通知订阅方并读回持久值", async () => {
    const store = fakeStore({ [KEY]: "week" });
    const storage = createPrefetchedKvPreferenceStorage(store);
    storage.preload([KEY]);
    const onChange = vi.fn();
    storage.subscribe(KEY, onChange);

    expect(storage.getItem(KEY)).toBeNull();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(storage.getItem(KEY)).toBe("week");
  });

  it("写先进内存再写穿回库，重建（重启）后读回同一值", async () => {
    const store = fakeStore();
    const storage = createPrefetchedKvPreferenceStorage(store);
    storage.preload([KEY]);

    storage.setItem(KEY, "allTime");

    expect(storage.getItem(KEY)).toBe("allTime");
    expect(store.setItem).toHaveBeenCalledWith(KEY, "allTime");
    const restarted = createPrefetchedKvPreferenceStorage(store);
    restarted.preload([KEY]);
    await vi.waitFor(() => expect(restarted.getItem(KEY)).toBe("allTime"));
  });

  it("预取落地前用户已写过的键不被旧值盖回", async () => {
    const pending = deferred<string | null>();
    const store = {
      getItem: vi.fn(() => pending.promise),
      setItem: vi.fn(() => Promise.resolve()),
    };
    const storage = createPrefetchedKvPreferenceStorage(store);
    storage.preload([KEY]);

    storage.setItem(KEY, "month");
    pending.resolve("week");
    await pending.promise;

    expect(storage.getItem(KEY)).toBe("month");
  });

  it("读库 / 写库失败都不外溢，内存值照常可用", async () => {
    const store = {
      getItem: vi.fn(() => Promise.reject(new Error("boom"))),
      setItem: vi.fn(() => Promise.reject(new Error("boom"))),
    };
    const storage = createPrefetchedKvPreferenceStorage(store);
    storage.preload([KEY]);

    storage.setItem(KEY, "week");
    await Promise.resolve();

    expect(storage.getItem(KEY)).toBe("week");
  });

  it("退订后不再收到通知", async () => {
    const store = fakeStore({ [KEY]: "week" });
    const storage = createPrefetchedKvPreferenceStorage(store);
    storage.preload([KEY]);
    const onChange = vi.fn();
    const unsubscribe = storage.subscribe(KEY, onChange);
    unsubscribe?.();

    await vi.waitFor(() => expect(storage.getItem(KEY)).toBe("week"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
