/** 通过私有 hook interface 验证账户活动 Tab 偏好的完整行为。 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAccountActivityTab } from "./useAccountActivityTab";

const STORAGE_KEY = "sigla-account-activity-tab-v1";
const ACTIVITY_TABS = [
  "balances",
  "positions",
  "outcomes",
  "orders",
  "twap",
  "chase",
  "tradeHistory",
  "funding",
  "orderHistory",
] as const;

describe("useAccountActivityTab", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("存储缺失时使用 Balances", () => {
    const { result } = renderHook(() => useAccountActivityTab());

    expect(result.current.activeTab).toBe("balances");
  });

  it.each(ACTIVITY_TABS)("选择 %s 后重新挂载仍恢复该 Tab", (tab) => {
    const first = renderHook(() => useAccountActivityTab());

    act(() => first.result.current.selectTab(tab));
    expect(first.result.current.activeTab).toBe(tab);
    first.unmount();

    const second = renderHook(() => useAccountActivityTab());
    expect(second.result.current.activeTab).toBe(tab);
  });

  it("非法持久化值回退到 Balances 并覆盖为有效值", () => {
    localStorage.setItem(STORAGE_KEY, "unknown");

    const { result } = renderHook(() => useAccountActivityTab());

    expect(result.current.activeTab).toBe("balances");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("balances");
  });

  it("非法持久化值的修复写回本宿主的 defaultTab，不是硬编码的全局默认（SIGLA-1288）", () => {
    localStorage.setItem(STORAGE_KEY, "unknown");

    const { result } = renderHook(() => useAccountActivityTab({ defaultTab: "positions" }));

    expect(result.current.activeTab).toBe("positions");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("positions");
  });

  it("忽略调用方传入的非法 Tab", () => {
    const { result } = renderHook(() => useAccountActivityTab());

    act(() => result.current.selectTab("unknown"));

    expect(result.current.activeTab).toBe("balances");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("localStorage 不可用时仍保留当前会话内选择", () => {
    vi.spyOn(globalThis.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });

    const { result } = renderHook(() => useAccountActivityTab());
    act(() => result.current.selectTab("positions"));

    expect(result.current.activeTab).toBe("positions");
  });

  it("宿主额外 tab 选中写入共享偏好（官方 11 个 tab 同一个 key）", () => {
    const { result } = renderHook(() =>
      useAccountActivityTab({ extraTabs: ["interest", "deposits-withdrawals"] }),
    );

    act(() => result.current.selectTab("interest"));

    expect(result.current.activeTab).toBe("interest");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("interest");
  });

  it.each(["interest", "deposits-withdrawals"] as const)(
    "选择账本 tab %s 后重新挂载仍恢复该 tab",
    (tab) => {
      const first = renderHook(() =>
        useAccountActivityTab({ extraTabs: ["interest", "deposits-withdrawals"] }),
      );
      act(() => first.result.current.selectTab(tab));
      first.unmount();

      const second = renderHook(() =>
        useAccountActivityTab({ extraTabs: ["interest", "deposits-withdrawals"] }),
      );
      expect(second.result.current.activeTab).toBe(tab);
    },
  );

  it("标准宿主（如交易页）读到 Portfolio 账本 tab：回落本宿主默认，不修复存储", () => {
    localStorage.setItem(STORAGE_KEY, "interest");

    const { result } = renderHook(() => useAccountActivityTab());

    expect(result.current.activeTab).toBe("balances");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("interest");
  });

  it("深链 initialTab 覆盖首屏选中但不改写偏好；非法值回落到偏好", () => {
    localStorage.setItem(STORAGE_KEY, "positions");

    const deepLinked = renderHook(() =>
      useAccountActivityTab({ extraTabs: ["interest"], initialTab: "interest" }),
    );
    expect(deepLinked.result.current.activeTab).toBe("interest");
    deepLinked.unmount();

    const invalid = renderHook(() => useAccountActivityTab({ initialTab: "unknown" }));
    expect(invalid.result.current.activeTab).toBe("positions");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("positions");
  });

  it("宿主收窄 tab 集合：偏好里别的宿主写的合法 tab 回落本宿主默认，且不改写偏好", () => {
    localStorage.setItem(STORAGE_KEY, "outcomes");

    const { result } = renderHook(() =>
      useAccountActivityTab({ tabs: ["balances", "positions"], defaultTab: "positions" }),
    );

    expect(result.current.activeTab).toBe("positions");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("outcomes");
    act(() => result.current.selectTab("chase"));
    expect(result.current.activeTab).toBe("positions");
  });

  it("persist: false 既不读也不写浏览器偏好", () => {
    localStorage.setItem(STORAGE_KEY, "balances");

    const { result } = renderHook(() =>
      useAccountActivityTab({ defaultTab: "positions", persist: false }),
    );
    expect(result.current.activeTab).toBe("positions");

    act(() => result.current.selectTab("orders"));

    expect(result.current.activeTab).toBe("orders");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("balances");
  });

  it("persistExtraTabs: false 时标准 tab 照常持久化，额外 tab 只留会话内（vault 专属 tab，SIGLA-1307）", () => {
    const { result } = renderHook(() =>
      useAccountActivityTab({
        defaultTab: "positions",
        extraTabs: ["vault-deposits-withdrawals"],
        persistExtraTabs: false,
      }),
    );

    act(() => result.current.selectTab("vault-deposits-withdrawals"));
    expect(result.current.activeTab).toBe("vault-deposits-withdrawals");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    act(() => result.current.selectTab("tradeHistory"));
    expect(result.current.activeTab).toBe("tradeHistory");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("tradeHistory");
  });
});
