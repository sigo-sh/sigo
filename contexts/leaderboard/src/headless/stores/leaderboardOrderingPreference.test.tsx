// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LEADERBOARD_ORDERING_STORAGE_KEY } from "../../infrastructure/leaderboardOrderingPreferenceWire";
import {
  bindLeaderboardPreferenceStorage,
  useLeaderboardOrdering,
  type LeaderboardPreferenceStorage,
} from "./leaderboardPreferences";

function memoryStorage(initial?: string): LeaderboardPreferenceStorage & {
  readonly disk: Map<string, string>;
  readonly emit: () => void;
} {
  const disk = new Map<string, string>();
  if (initial !== undefined) disk.set(LEADERBOARD_ORDERING_STORAGE_KEY, initial);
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

const brokenStorage: LeaderboardPreferenceStorage = {
  getItem: () => {
    throw new Error("storage unavailable");
  },
  setItem: () => {
    throw new Error("storage unavailable");
  },
};

describe("useLeaderboardOrdering", () => {
  afterEach(() => {
    bindLeaderboardPreferenceStorage(undefined);
  });

  it("无偏好时默认 PNL 降序", () => {
    bindLeaderboardPreferenceStorage(memoryStorage());

    const { result } = renderHook(() => useLeaderboardOrdering());

    expect(result.current[0]).toEqual({ key: "pnl", direction: "desc" });
  });

  it("换列从升序起、同列升降翻转，每次选择都以版本化 JSON 落盘", () => {
    const storage = memoryStorage();
    bindLeaderboardPreferenceStorage(storage);
    const { result } = renderHook(() => useLeaderboardOrdering());

    act(() => result.current[1]("volume"));
    expect(result.current[0]).toEqual({ key: "volume", direction: "asc" });

    act(() => result.current[1]("volume"));
    expect(result.current[0]).toEqual({ key: "volume", direction: "desc" });
    expect(storage.disk.get(LEADERBOARD_ORDERING_STORAGE_KEY)).toBe(
      '{"version":1,"key":"volume","direction":"desc"}',
    );
  });

  it("重新挂载从注入 storage 恢复上次 ordering", () => {
    bindLeaderboardPreferenceStorage(memoryStorage('{"version":1,"key":"roi","direction":"asc"}'));

    const { result } = renderHook(() => useLeaderboardOrdering());

    expect(result.current[0]).toEqual({ key: "roi", direction: "asc" });
  });

  it("损坏偏好回退 PNL 降序", () => {
    bindLeaderboardPreferenceStorage(memoryStorage("{"));

    const { result } = renderHook(() => useLeaderboardOrdering());

    expect(result.current[0]).toEqual({ key: "pnl", direction: "desc" });
  });

  it("storage 读写失败时仍保留本次会话内选择且不抛错", () => {
    bindLeaderboardPreferenceStorage(brokenStorage);
    const { result } = renderHook(() => useLeaderboardOrdering());

    expect(result.current[0]).toEqual({ key: "pnl", direction: "desc" });
    act(() => result.current[1]("roi"));

    expect(result.current[0]).toEqual({ key: "roi", direction: "asc" });
  });

  it("未注入 storage 时退化为会话内存态", () => {
    const first = renderHook(() => useLeaderboardOrdering());
    act(() => first.result.current[1]("accountValue"));
    first.unmount();

    const second = renderHook(() => useLeaderboardOrdering());

    expect(second.result.current[0]).toEqual({ key: "accountValue", direction: "asc" });
  });

  it("storage 经 subscribe 通知变更后重读（如异步预取落地）", () => {
    const storage = memoryStorage();
    bindLeaderboardPreferenceStorage(storage);
    const { result } = renderHook(() => useLeaderboardOrdering());

    act(() => {
      storage.disk.set(
        LEADERBOARD_ORDERING_STORAGE_KEY,
        '{"version":1,"key":"accountValue","direction":"desc"}',
      );
      storage.emit();
    });

    expect(result.current[0]).toEqual({ key: "accountValue", direction: "desc" });
  });

  it("运行期改注 storage 后已挂载消费方立即按新 storage 重读", () => {
    bindLeaderboardPreferenceStorage(memoryStorage());
    const { result } = renderHook(() => useLeaderboardOrdering());

    act(() =>
      bindLeaderboardPreferenceStorage(
        memoryStorage('{"version":1,"key":"volume","direction":"asc"}'),
      ),
    );

    expect(result.current[0]).toEqual({ key: "volume", direction: "asc" });
  });

  it("换注入后只跟随新 storage 的变更通知", () => {
    const previous = memoryStorage();
    bindLeaderboardPreferenceStorage(previous);
    const { result } = renderHook(() => useLeaderboardOrdering());
    const next = memoryStorage();
    act(() => bindLeaderboardPreferenceStorage(next));

    act(() => {
      next.disk.set(
        LEADERBOARD_ORDERING_STORAGE_KEY,
        '{"version":1,"key":"roi","direction":"desc"}',
      );
      next.emit();
    });

    expect(result.current[0]).toEqual({ key: "roi", direction: "desc" });
  });
});
