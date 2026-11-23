// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindVaultsPreferenceStorage, useVaultRangePreference } from "@sigla/vaults";
import { VAULT_RANGE_STORAGE_KEY } from "@sigla/vaults/testing";

import { webVaultsPreferenceStorage } from "./webVaultsPreferenceStorage";

describe("useVaultRangePreference × webVaultsPreferenceStorage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    bindVaultsPreferenceStorage(webVaultsPreferenceStorage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("列表与详情首次都使用 30D 对应的 month", () => {
    const { result } = renderHook(() => useVaultRangePreference());

    expect(result.current[0]).toBe("month");
  });

  it("选择窗口后落盘，重新挂载仍恢复同一 canonical range", () => {
    const first = renderHook(() => useVaultRangePreference());

    act(() => first.result.current[1]("week"));
    expect(first.result.current[0]).toBe("week");
    expect(localStorage.getItem(VAULT_RANGE_STORAGE_KEY)).toBe("week");
    first.unmount();

    const second = renderHook(() => useVaultRangePreference());
    expect(second.result.current[0]).toBe("week");
  });

  it("非法持久化值回退到 month", () => {
    localStorage.setItem(VAULT_RANGE_STORAGE_KEY, "30D");

    const { result } = renderHook(() => useVaultRangePreference());

    expect(result.current[0]).toBe("month");
  });

  it("localStorage 不可用时仍保留当前会话内选择", () => {
    vi.spyOn(globalThis.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    const { result } = renderHook(() => useVaultRangePreference());

    act(() => result.current[1]("allTime"));

    expect(result.current[0]).toBe("allTime");
  });

  it("其它标签改写 localStorage 后经 storage 事件重读", () => {
    const { result } = renderHook(() => useVaultRangePreference());

    act(() => {
      localStorage.setItem(VAULT_RANGE_STORAGE_KEY, "day");
      window.dispatchEvent(new StorageEvent("storage", { key: VAULT_RANGE_STORAGE_KEY }));
    });

    expect(result.current[0]).toBe("day");
  });
});
