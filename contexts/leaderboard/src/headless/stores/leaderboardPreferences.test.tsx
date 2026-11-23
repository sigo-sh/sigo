// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  bindLeaderboardPreferenceStorage,
  useLeaderboardWindow,
  type LeaderboardPreferenceStorage,
} from "./leaderboardPreferences";

const WINDOW_KEY = "sigla.leaderboard.window.v1";

describe("useLeaderboardWindow", () => {
  afterEach(() => bindLeaderboardPreferenceStorage(undefined));

  it("未注入 storage 时默认 30D，切换后在本会话重新挂载仍保持", () => {
    const first = renderHook(() => useLeaderboardWindow());
    expect(first.result.current[0]).toBe("month");

    act(() => first.result.current[1]("week"));
    first.unmount();

    const second = renderHook(() => useLeaderboardWindow());
    expect(second.result.current[0]).toBe("week");
  });

  it("从注入 storage 恢复窗口，切换以裸串落盘并在新会话恢复", () => {
    const disk = new Map([[WINDOW_KEY, "week"]]);
    const storage = {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => void disk.set(key, value),
    };
    bindLeaderboardPreferenceStorage(storage);
    const first = renderHook(() => useLeaderboardWindow());
    expect(first.result.current[0]).toBe("week");

    act(() => first.result.current[1]("day"));
    expect(disk.get(WINDOW_KEY)).toBe("day");
    first.unmount();
    bindLeaderboardPreferenceStorage(storage);

    const second = renderHook(() => useLeaderboardWindow());
    expect(second.result.current[0]).toBe("day");
  });

  it.each(["getItem", "setItem", "subscribe"] as const)("storage %s 抛错不阻断切窗", (failure) => {
    const disk = new Map<string, string>();
    const storage: LeaderboardPreferenceStorage = {
      getItem: (key) => {
        if (failure === "getItem") throw new Error("unavailable");
        return disk.get(key) ?? null;
      },
      setItem: (key, value) => {
        if (failure === "setItem") throw new Error("unavailable");
        disk.set(key, value);
      },
      subscribe: () => {
        if (failure === "subscribe") throw new Error("unavailable");
        return () => undefined;
      },
    };
    bindLeaderboardPreferenceStorage(storage);
    const { result } = renderHook(() => useLeaderboardWindow());
    expect(result.current[0]).toBe("month");

    act(() => result.current[1]("week"));
    expect(result.current[0]).toBe("week");
  });

  it("旧 storage 退订抛错仍可重新注入并恢复窗口", () => {
    bindLeaderboardPreferenceStorage({
      getItem: () => null,
      setItem: () => undefined,
      subscribe: () => () => {
        throw new Error("unavailable");
      },
    });
    expect(() =>
      bindLeaderboardPreferenceStorage({
        getItem: () => "week",
        setItem: () => undefined,
      }),
    ).not.toThrow();
    const { result } = renderHook(() => useLeaderboardWindow());
    expect(result.current[0]).toBe("week");
  });

  it("只收到窗口 key 的外部通知后立即重读，换 storage 后退订旧通知", () => {
    const disk = new Map<string, string>();
    const subscriptions = new Map<string, () => void>();
    bindLeaderboardPreferenceStorage({
      getItem: (key) => disk.get(key) ?? null,
      setItem: (key, value) => void disk.set(key, value),
      subscribe: (key, onChange) => {
        subscriptions.set(key, onChange);
        return () => void subscriptions.delete(key);
      },
    });
    const { result } = renderHook(() => useLeaderboardWindow());
    act(() => {
      disk.set(WINDOW_KEY, "week");
      subscriptions.get(WINDOW_KEY)?.();
    });
    expect(result.current[0]).toBe("week");

    act(() => bindLeaderboardPreferenceStorage(undefined));
    expect(subscriptions.size).toBe(0);
    expect(result.current[0]).toBe("month");
  });
});
