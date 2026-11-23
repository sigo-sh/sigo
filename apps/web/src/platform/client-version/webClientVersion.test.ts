import { describe, expect, it, vi } from "vitest";

import { reloadOncePerRelease } from "./webClientVersion";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe("reloadOncePerRelease（ADR-0319 §6：每个 release 最多自动刷新一次）", () => {
  it("同一 release 只刷一次；换了 release 再刷一次", () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    expect(reloadOncePerRelease("100", storage, reload)).toBe(true);
    expect(reloadOncePerRelease("100", storage, reload)).toBe(false);
    expect(reloadOncePerRelease("101", storage, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("存储不可用 / 读写抛错：不自动刷新（守不住门就不刷，免得死循环）", () => {
    const reload = vi.fn();
    expect(reloadOncePerRelease("100", null, reload)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => undefined,
    };
    expect(reloadOncePerRelease("100", throwing, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
