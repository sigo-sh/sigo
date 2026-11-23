// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  bindVaultsPreferenceStorage,
  useVaultFilterPreference,
  useVaultRangePreference,
  useVaultSortPreference,
  type VaultsPreferenceStorage,
} from "../../index";
import {
  VAULT_FILTER_STORAGE_KEY,
  VAULT_RANGE_STORAGE_KEY,
  VAULT_SORT_STORAGE_KEY,
} from "./vaultPreferenceKeys";

function memoryStorage(): VaultsPreferenceStorage & {
  readonly disk: Map<string, string>;
  readonly emit: () => void;
} {
  const disk = new Map<string, string>();
  const listeners = new Set<() => void>();
  return {
    disk,
    emit: () => {
      for (const listener of listeners) listener();
    },
    getItem: (key) => disk.get(key) ?? null,
    setItem: (key, value) => void disk.set(key, value),
    subscribe: (_key, onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

const brokenStorage: VaultsPreferenceStorage = {
  getItem: () => {
    throw new Error("storage unavailable");
  },
  setItem: () => {
    throw new Error("storage unavailable");
  },
};

afterEach(() => bindVaultsPreferenceStorage(undefined));

describe("useVaultRangePreference", () => {
  it("首次使用 30D 对应的 month", () => {
    bindVaultsPreferenceStorage(memoryStorage());
    const { result } = renderHook(() => useVaultRangePreference());
    expect(result.current[0]).toBe("month");
  });

  it("选择后写入注入的 storage，重新挂载（列表 → 详情）恢复同一档", () => {
    const storage = memoryStorage();
    bindVaultsPreferenceStorage(storage);
    const list = renderHook(() => useVaultRangePreference());

    act(() => list.result.current[1]("week"));
    expect(list.result.current[0]).toBe("week");
    expect(storage.disk.get(VAULT_RANGE_STORAGE_KEY)).toBe("week");
    list.unmount();

    const detail = renderHook(() => useVaultRangePreference());
    expect(detail.result.current[0]).toBe("week");
  });

  it("同时挂载的两个消费方共享同一份选择", () => {
    bindVaultsPreferenceStorage(memoryStorage());
    const first = renderHook(() => useVaultRangePreference());
    const second = renderHook(() => useVaultRangePreference());

    act(() => first.result.current[1]("allTime"));
    expect(second.result.current[0]).toBe("allTime");
  });

  it("非法持久化值回退到 month", () => {
    const storage = memoryStorage();
    storage.disk.set(VAULT_RANGE_STORAGE_KEY, "30D");
    bindVaultsPreferenceStorage(storage);
    const { result } = renderHook(() => useVaultRangePreference());
    expect(result.current[0]).toBe("month");
  });

  it("storage 侧变更经 subscribe 通知后重读", () => {
    const storage = memoryStorage();
    bindVaultsPreferenceStorage(storage);
    const { result } = renderHook(() => useVaultRangePreference());

    act(() => {
      storage.disk.set(VAULT_RANGE_STORAGE_KEY, "day");
      storage.emit();
    });
    expect(result.current[0]).toBe("day");
  });

  it("storage 抛错或未注入时仍保留本会话内选择", () => {
    bindVaultsPreferenceStorage(brokenStorage);
    const broken = renderHook(() => useVaultRangePreference());
    act(() => broken.result.current[1]("allTime"));
    expect(broken.result.current[0]).toBe("allTime");
    broken.unmount();

    bindVaultsPreferenceStorage(undefined);
    const unconfigured = renderHook(() => useVaultRangePreference());
    act(() => unconfigured.result.current[1]("week"));
    expect(unconfigured.result.current[0]).toBe("week");
  });
});

describe("Vault 列表偏好", () => {
  it("合法空筛选冷启仍为空，不回落默认", () => {
    const storage = memoryStorage();
    storage.disk.set(VAULT_FILTER_STORAGE_KEY, "[]");
    bindVaultsPreferenceStorage(storage);
    const { result } = renderHook(() => useVaultFilterPreference());
    expect(result.current[0]).toEqual([]);
  });

  it.each([
    "broken",
    "null",
    "[]",
    '{"key":"price","direction":"asc"}',
    '{"key":"apr","direction":"up"}',
  ])("非法排序 %s 整份回默认", (raw) => {
    const storage = memoryStorage();
    storage.disk.set(VAULT_SORT_STORAGE_KEY, raw);
    bindVaultsPreferenceStorage(storage);
    const { result } = renderHook(() => useVaultSortPreference());
    expect(result.current[0]).toEqual({ key: "tvl", direction: "desc" });
  });

  it.each(["broken", "null", "{}", '["leading","unknown"]'])(
    "非法筛选 %s 整份回默认，不部分采纳",
    (raw) => {
      const storage = memoryStorage();
      storage.disk.set(VAULT_FILTER_STORAGE_KEY, raw);
      bindVaultsPreferenceStorage(storage);
      const { result } = renderHook(() => useVaultFilterPreference());
      expect(result.current[0]).toEqual(["leading", "deposited", "others"]);
    },
  );

  it("同时挂载的列表共享功能更新，跨 storage 通知也读回", () => {
    const storage = memoryStorage();
    bindVaultsPreferenceStorage(storage);
    const first = renderHook(() => useVaultSortPreference());
    const second = renderHook(() => useVaultSortPreference());

    act(() => first.result.current[1]((current) => ({ ...current, direction: "asc" })));
    expect(second.result.current[0]).toEqual({ key: "tvl", direction: "asc" });

    act(() => {
      storage.disk.set(VAULT_SORT_STORAGE_KEY, '{"key":"age","direction":"desc"}');
      storage.emit();
    });
    expect(first.result.current[0]).toEqual({ key: "age", direction: "desc" });
  });

  it("只写失败时选择仍留本会话，不被可读旧值覆盖", () => {
    bindVaultsPreferenceStorage({
      getItem: () => '["others"]',
      setItem: brokenStorage.setItem,
    });
    const list = renderHook(() => useVaultFilterPreference());
    act(() => list.result.current[1](["leading", "closed"]));
    expect(list.result.current[0]).toEqual(["leading", "closed"]);
    list.unmount();
    const remounted = renderHook(() => useVaultFilterPreference());
    expect(remounted.result.current[0]).toEqual(["leading", "closed"]);
  });

  it.each(["subscribe", "unsubscribe"])("storage 的 %s 抛错不阻断列表选择或离开", (failure) => {
    const storage = memoryStorage();
    bindVaultsPreferenceStorage({
      ...storage,
      subscribe: () => {
        if (failure === "subscribe") throw new Error("storage subscription unavailable");
        return () => {
          throw new Error("storage unsubscribe unavailable");
        };
      },
    });
    const list = renderHook(() => useVaultFilterPreference());
    act(() => list.result.current[1](["closed"]));
    expect(list.result.current[0]).toEqual(["closed"]);
    expect(() => list.unmount()).not.toThrow();
  });

  it("读写均失败或未注入时排序与筛选仍可选择", () => {
    bindVaultsPreferenceStorage(brokenStorage);
    const sort = renderHook(() => useVaultSortPreference());
    act(() => sort.result.current[1]({ key: "yourDeposit", direction: "desc" }));
    expect(sort.result.current[0]).toEqual({ key: "yourDeposit", direction: "desc" });
    sort.unmount();
    bindVaultsPreferenceStorage(undefined);
    const filters = renderHook(() => useVaultFilterPreference());
    act(() =>
      filters.result.current[1]((current) => current.filter((filter) => filter !== "leading")),
    );
    expect(filters.result.current[0]).toEqual(["deposited", "others"]);
  });

  it("筛选选择冷启读回固定顺序，不保留点击顺序", () => {
    const storage = memoryStorage();
    bindVaultsPreferenceStorage(storage);
    const list = renderHook(() => useVaultFilterPreference());

    act(() => list.result.current[1](["closed", "others", "leading"]));
    list.unmount();
    bindVaultsPreferenceStorage(storage);

    const remounted = renderHook(() => useVaultFilterPreference());
    expect(remounted.result.current[0]).toEqual(["leading", "others", "closed"]);
    expect(storage.disk.get(VAULT_FILTER_STORAGE_KEY)).toBe('["leading","others","closed"]');
  });

  it("排序选择写入 storage，冷启及重新挂载读回同一列和方向", () => {
    const storage = memoryStorage();
    bindVaultsPreferenceStorage(storage);
    const list = renderHook(() => useVaultSortPreference());

    const selected = { key: "apr", direction: "asc", range: "week" } as const;
    act(() => list.result.current[1](selected));
    expect(storage.disk.get(VAULT_SORT_STORAGE_KEY)).toBe('{"key":"apr","direction":"asc"}');
    list.unmount();

    bindVaultsPreferenceStorage(storage);
    const remounted = renderHook(() => useVaultSortPreference());
    expect(remounted.result.current[0]).toEqual({ key: "apr", direction: "asc" });
  });

  it("注入时把三档偏好键交给底座 preload（键名不出 context）", () => {
    const preloaded: string[] = [];
    bindVaultsPreferenceStorage({
      ...memoryStorage(),
      preload: (keys) => preloaded.push(...keys),
    });
    expect(preloaded).toEqual([
      VAULT_RANGE_STORAGE_KEY,
      VAULT_SORT_STORAGE_KEY,
      VAULT_FILTER_STORAGE_KEY,
    ]);
  });
});
