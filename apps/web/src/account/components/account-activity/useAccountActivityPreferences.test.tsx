import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
} from "@sigla/portfolio/testing";

import { useAccountActivityPreferences } from "./useAccountActivityPreferences";

describe("useAccountActivityPreferences", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("首次使用时提供各张表各自的默认偏好", () => {
    const { result } = renderHook(() => useAccountActivityPreferences());

    expect(result.current.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
  });

  it("更新不同表的偏好后重新挂载仍分别恢复", () => {
    const first = renderHook(() => useAccountActivityPreferences());

    act(() => {
      first.result.current.updateTable("openOrders", {
        type: "spot",
        side: "buy",
        market: "market:@1",
        ordering: { column: "price", direction: "asc" },
      });
      first.result.current.updateTable("balances", {
        asset: "active",
        hideSmallBalances: true,
        ordering: { column: "usdcValue", direction: "desc" },
      });
      first.result.current.updateTable("tradeHistory", {
        role: "maker",
        aggregate: true,
        ordering: { column: "time", direction: "asc" },
      });
      first.result.current.updateTable("fundingHistory", {
        ordering: { column: "payment", direction: "desc" },
      });
      first.result.current.updateTable("orderHistory", {
        ordering: { column: "orderId", direction: "asc" },
      });
      first.result.current.updateTable("outcomes", {
        side: "no",
        market: "market:outcome:123",
      });
    });
    first.unmount();

    const second = renderHook(() => useAccountActivityPreferences());
    expect(second.result.current.preferences.tables.openOrders).toMatchObject({
      type: "spot",
      side: "buy",
      market: "market:@1",
      ordering: { column: "price", direction: "asc" },
    });
    expect(second.result.current.preferences.tables.balances).toMatchObject({
      asset: "active",
      hideSmallBalances: true,
      ordering: { column: "usdcValue", direction: "desc" },
    });
    expect(second.result.current.preferences.tables.tradeHistory).toMatchObject({
      role: "maker",
      aggregate: true,
      ordering: { column: "time", direction: "asc" },
    });
    expect(second.result.current.preferences.tables.fundingHistory.ordering).toEqual({
      column: "payment",
      direction: "desc",
    });
    expect(second.result.current.preferences.tables.orderHistory.ordering).toEqual({
      column: "orderId",
      direction: "asc",
    });
    expect(second.result.current.preferences.tables.outcomes).toEqual({
      side: "no",
      market: "market:outcome:123",
      ordering: null,
    });
  });

  it("逐字段修复 malformed JSON 与未知枚举，同时保留同表有效字段", () => {
    localStorage.setItem(
      ACCOUNT_ACTIVITY_PREFERENCES_KEY,
      JSON.stringify({
        version: 1,
        tables: {
          openOrders: {
            type: "future",
            side: "sell",
            market: 42,
            ordering: { column: "not-a-column", direction: "asc" },
          },
          balances: { asset: "market:HYPE", hideSmallBalances: "yes" },
          tradeHistory: { role: "taker", aggregate: true },
          fundingHistory: { side: "sideways", market: "active" },
          orderHistory: { type: "outcomes", side: "buy", market: "all" },
        },
      }),
    );

    const { result } = renderHook(() => useAccountActivityPreferences());

    expect(result.current.preferences.tables.openOrders).toMatchObject({
      type: "all",
      side: "sell",
      market: "all",
      ordering: null,
    });
    expect(result.current.preferences.tables.balances).toMatchObject({
      asset: "market:HYPE",
      hideSmallBalances: true,
    });
    expect(result.current.preferences.tables.tradeHistory).toMatchObject({
      role: "taker",
      aggregate: true,
    });
    expect(result.current.preferences.tables.fundingHistory).toMatchObject({
      side: "all",
      market: "active",
    });
    expect(result.current.preferences.tables.orderHistory).toMatchObject({
      type: "outcomes",
      side: "buy",
      market: "all",
    });
    expect(JSON.parse(localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY) ?? "null")).toEqual(
      result.current.preferences,
    );
  });

  it("不可解析或版本未知时安全回退并修复存储", () => {
    localStorage.setItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY, "not-json");
    const malformed = renderHook(() => useAccountActivityPreferences());
    expect(malformed.result.current.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    malformed.unmount();

    localStorage.setItem(
      ACCOUNT_ACTIVITY_PREFERENCES_KEY,
      JSON.stringify({ version: 99, tables: {} }),
    );
    const unknownVersion = renderHook(() => useAccountActivityPreferences());
    expect(unknownVersion.result.current.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
  });

  it("localStorage 不可用时仍保留会话内更新", () => {
    vi.spyOn(globalThis.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    const { result } = renderHook(() => useAccountActivityPreferences());

    act(() => result.current.updateTable("fundingHistory", { side: "sell" }));

    expect(result.current.preferences.tables.fundingHistory.side).toBe("sell");
  });

  describe("persist: orderingOnly（第三方地址只读视角，如 vault 详情，SIGLA-1307）", () => {
    it("起步时用已存偏好里的 ordering 覆盖 initial 的筛选起步值，其余字段保留 initial", () => {
      localStorage.setItem(
        ACCOUNT_ACTIVITY_PREFERENCES_KEY,
        JSON.stringify({
          version: 1,
          tables: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
            positions: {
              side: "buy",
              market: "all",
              ordering: { column: "size", direction: "asc" },
            },
            tradeHistory: {
              ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory,
              aggregate: false,
              ordering: { column: "time", direction: "asc" },
            },
          },
        }),
      );
      const initial = {
        ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
        tables: {
          ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
          tradeHistory: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory,
            aggregate: true,
          },
        },
      };

      const { result } = renderHook(() =>
        useAccountActivityPreferences({ persist: "orderingOnly", initial }),
      );

      // ordering 跟交易页共用：从存储叠上来。
      expect(result.current.preferences.tables.positions.ordering).toEqual({
        column: "size",
        direction: "asc",
      });
      expect(result.current.preferences.tables.tradeHistory.ordering).toEqual({
        column: "time",
        direction: "asc",
      });
      // 筛选 / Aggregate 不继承交易页的存储值，只认 initial（vault 页 Aggregate 默认开）。
      expect(result.current.preferences.tables.positions.side).toBe("all");
      expect(result.current.preferences.tables.tradeHistory.aggregate).toBe(true);
    });

    it("改排序只 patch 对应表的 ordering，不覆盖交易页已存的筛选，也不写本次会话的筛选 / Aggregate", () => {
      localStorage.setItem(
        ACCOUNT_ACTIVITY_PREFERENCES_KEY,
        JSON.stringify({
          version: 1,
          tables: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
            positions: { side: "buy", market: "market:perp:BTC", ordering: null },
          },
        }),
      );

      const { result } = renderHook(() =>
        useAccountActivityPreferences({ persist: "orderingOnly" }),
      );
      act(() => {
        // 会话内改筛选：只改本地状态，不该出现在存储里。
        result.current.updateTable("positions", { side: "sell" });
        result.current.updateTable("positions", { ordering: { column: "size", direction: "asc" } });
      });

      expect(result.current.preferences.tables.positions.side).toBe("sell");
      expect(result.current.preferences.tables.positions.ordering).toEqual({
        column: "size",
        direction: "asc",
      });
      const stored = JSON.parse(
        localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY) ?? "null",
      ) as typeof DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
      // 存储里交易页写的 side / market 原样不变，只有 ordering 被 vault 的改动 patch 掉。
      expect(stored.tables.positions).toEqual({
        side: "buy",
        market: "market:perp:BTC",
        ordering: { column: "size", direction: "asc" },
      });
    });

    it("clearFilters 不写存储（它不改 ordering，orderingOnly 没有筛选字段的所有权）", () => {
      localStorage.setItem(
        ACCOUNT_ACTIVITY_PREFERENCES_KEY,
        JSON.stringify({
          version: 1,
          tables: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
            positions: {
              side: "buy",
              market: "all",
              ordering: { column: "size", direction: "asc" },
            },
          },
        }),
      );

      const { result } = renderHook(() =>
        useAccountActivityPreferences({
          persist: "orderingOnly",
          initial: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
            tables: {
              ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
              positions: { side: "sell", market: "all", ordering: null },
            },
          },
        }),
      );
      act(() => result.current.clearFilters("positions"));

      expect(result.current.preferences.tables.positions.side).toBe("all");
      const stored = JSON.parse(
        localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY) ?? "null",
      ) as typeof DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
      expect(stored.tables.positions.side).toBe("buy");
    });
  });

  describe("persist: none（测试隔离 / 第三方地址视图完全不读写）", () => {
    it("不读存储、更新不写存储", () => {
      localStorage.setItem(
        ACCOUNT_ACTIVITY_PREFERENCES_KEY,
        JSON.stringify({
          version: 1,
          tables: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
            positions: {
              side: "buy",
              market: "all",
              ordering: { column: "size", direction: "asc" },
            },
          },
        }),
      );

      const { result } = renderHook(() => useAccountActivityPreferences({ persist: "none" }));
      expect(result.current.preferences.tables.positions.side).toBe("all");

      act(() =>
        result.current.updateTable("positions", { ordering: { column: "size", direction: "asc" } }),
      );

      expect(result.current.preferences.tables.positions.ordering).toEqual({
        column: "size",
        direction: "asc",
      });
      const stored = JSON.parse(
        localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY) ?? "null",
      ) as typeof DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
      expect(stored.tables.positions.side).toBe("buy");
      expect(stored.tables.positions.ordering).toEqual({ column: "size", direction: "asc" });
    });
  });
});
