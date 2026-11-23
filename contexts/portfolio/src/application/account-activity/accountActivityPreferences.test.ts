import { describe, expect, it } from "vitest";

import {
  clearAccountActivityFilters,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  hasActiveAccountActivityFilters,
  isAccountActivityTwapTypeFilter,
  parseAccountActivityPreferences,
  readAccountActivityPreferences,
  serializeAccountActivityPreferences,
  updateAccountActivityPreferenceTable,
} from "./accountActivityPreferences";
import type { AccountActivityTypeFilter } from "./accountActivityProjection";

function stored(value: unknown): string {
  return JSON.stringify(value);
}

describe("账户活动偏好的版本与校验", () => {
  it("空 storage 用默认值且无需修复", () => {
    expect(readAccountActivityPreferences(null)).toEqual({
      preferences: DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      shouldRepairStorage: false,
    });
  });

  it("非法 JSON 回落默认值并要求修复 storage", () => {
    const result = readAccountActivityPreferences("{not json");

    expect(result.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("未知版本整份回落默认值，不做半份合并", () => {
    const result = readAccountActivityPreferences(
      stored({ version: 99, tables: { tradeHistory: { side: "buy" } } }),
    );

    expect(result.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("未知 enum 只回落该字段，同表其余合法字段保留", () => {
    const parsed = parseAccountActivityPreferences({
      version: 1,
      tables: {
        tradeHistory: {
          type: "commodities",
          side: "sell",
          role: "principal",
          market: "market:perp:SOL",
          aggregate: true,
        },
      },
    });

    expect(parsed.tables.tradeHistory).toEqual({
      type: "all",
      side: "sell",
      role: "all",
      market: "market:perp:SOL",
      aggregate: true,
      ordering: null,
    });
  });

  it("未知排序 key 与非法方向都归约成「无 ordering」", () => {
    const parsed = parseAccountActivityPreferences({
      version: 1,
      tables: {
        tradeHistory: { ordering: { column: "vibes", direction: "asc" } },
        orderHistory: { ordering: { column: "status", direction: "sideways" } },
        fundingHistory: { ordering: { column: "rate", direction: "desc" } },
      },
    });

    expect(parsed.tables.tradeHistory.ordering).toBeNull();
    expect(parsed.tables.orderHistory.ordering).toBeNull();
    expect(parsed.tables.fundingHistory.ordering).toEqual({ column: "rate", direction: "desc" });
  });

  it("排序 key 按表校验：Trade History 不接受 Order History 才有的列", () => {
    const parsed = parseAccountActivityPreferences({
      version: 1,
      tables: { tradeHistory: { ordering: { column: "orderId", direction: "asc" } } },
    });

    expect(parsed.tables.tradeHistory.ordering).toBeNull();
  });

  it("裸 `market:` 前缀不算合法市场值", () => {
    const parsed = parseAccountActivityPreferences({
      version: 1,
      tables: { orderHistory: { market: "market:" } },
    });

    expect(parsed.tables.orderHistory.market).toBe("all");
  });

  it("已归一化的串不要求回写，被修过的串要求回写", () => {
    const canonical = serializeAccountActivityPreferences(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);

    expect(readAccountActivityPreferences(canonical).shouldRepairStorage).toBe(false);
    expect(
      readAccountActivityPreferences(stored({ version: 1, tables: { tradeHistory: {} } }))
        .shouldRepairStorage,
    ).toBe(true);
  });
});

describe("Trade History Aggregate 默认值（对齐官方 hyperliquid.aggregate_fills_by_time）", () => {
  it("契约默认值为开", () => {
    expect(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory.aggregate).toBe(true);
  });

  it("持久化 payload 缺 aggregate 键时回落为开", () => {
    const parsed = parseAccountActivityPreferences({ version: 1, tables: { tradeHistory: {} } });

    expect(parsed.tables.tradeHistory.aggregate).toBe(true);
  });

  it("已持久化的 aggregate:false 原样生效，不迁移", () => {
    const parsed = parseAccountActivityPreferences({
      version: 1,
      tables: { tradeHistory: { aggregate: false } },
    });

    expect(parsed.tables.tradeHistory.aggregate).toBe(false);
  });
});

describe("账户活动偏好的单表更新", () => {
  it("补丁只落在目标表上", () => {
    const next = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "tradeHistory",
      { aggregate: false },
    );

    expect(next.tables.tradeHistory.aggregate).toBe(false);
    expect(next.tables.orderHistory).toEqual(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.orderHistory,
    );
  });
});

describe("生效中的筛选与清除", () => {
  it("只有筛选算「生效」，排序与 Aggregate 不算", () => {
    const sorted = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "tradeHistory",
      { ordering: { column: "fee", direction: "desc" }, aggregate: true },
    );

    expect(hasActiveAccountActivityFilters(sorted, "tradeHistory")).toBe(false);
  });

  it("Trade History 的 Role 也是筛选", () => {
    const filtered = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "tradeHistory",
      { role: "maker" },
    );

    expect(hasActiveAccountActivityFilters(filtered, "tradeHistory")).toBe(true);
  });

  it("Funding History 只有 Side / Market 两个筛选轴", () => {
    const filtered = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "fundingHistory",
      { market: "market:perp:BTC" },
    );

    expect(hasActiveAccountActivityFilters(filtered, "fundingHistory")).toBe(true);
  });

  it("清除只清筛选，保留 ordering 与 Aggregate", () => {
    const dirty = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "tradeHistory",
      {
        type: "spot",
        side: "sell",
        role: "taker",
        market: "market:spot:@1",
        aggregate: true,
        ordering: { column: "size", direction: "desc" },
      },
    );

    const cleared = clearAccountActivityFilters(dirty, "tradeHistory");

    expect(hasActiveAccountActivityFilters(cleared, "tradeHistory")).toBe(false);
    expect(cleared.tables.tradeHistory.aggregate).toBe(true);
    expect(cleared.tables.tradeHistory.ordering).toEqual({ column: "size", direction: "desc" });
  });

  it("Open Orders 三个筛选轴任一非 all 都算生效（SIGLA-513）", () => {
    (["type", "side", "market"] as const).forEach((axis) => {
      const value = axis === "market" ? "market:perp:BTC" : axis === "type" ? "spot" : "sell";
      const filtered = updateAccountActivityPreferenceTable(
        DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
        "openOrders",
        { [axis]: value },
      );

      expect(hasActiveAccountActivityFilters(filtered, "openOrders")).toBe(true);
    });

    expect(
      hasActiveAccountActivityFilters(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "openOrders"),
    ).toBe(false);
  });

  it("Open Orders 的 ordering 不算生效筛选——排序不会让匹配集变空", () => {
    const sorted = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "openOrders",
      { ordering: { column: "originalSize", direction: "desc" } },
    );

    expect(hasActiveAccountActivityFilters(sorted, "openOrders")).toBe(false);
  });

  it("清空 Open Orders 把三个筛选恢复为 all，并保留 ordering", () => {
    const dirty = updateAccountActivityPreferenceTable(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      "openOrders",
      {
        type: "outcomes",
        side: "buy",
        market: "active",
        ordering: { column: "price", direction: "asc" },
      },
    );

    const cleared = clearAccountActivityFilters(dirty, "openOrders");

    expect(hasActiveAccountActivityFilters(cleared, "openOrders")).toBe(false);
    expect(cleared.tables.openOrders.type).toBe("all");
    expect(cleared.tables.openOrders.side).toBe("all");
    expect(cleared.tables.openOrders.market).toBe("all");
    expect(cleared.tables.openOrders.ordering).toEqual({ column: "price", direction: "asc" });
  });

  it("清 Open Orders 不动历史表的筛选", () => {
    const dirty = updateAccountActivityPreferenceTable(
      updateAccountActivityPreferenceTable(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "tradeHistory", {
        side: "buy",
      }),
      "openOrders",
      { type: "spot" },
    );

    const cleared = clearAccountActivityFilters(dirty, "openOrders");

    expect(hasActiveAccountActivityFilters(cleared, "tradeHistory")).toBe(true);
  });

  it("清一张表不动另一张表的筛选", () => {
    const dirty = updateAccountActivityPreferenceTable(
      updateAccountActivityPreferenceTable(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "orderHistory", {
        type: "perps",
      }),
      "tradeHistory",
      { side: "buy" },
    );

    const cleared = clearAccountActivityFilters(dirty, "tradeHistory");

    expect(hasActiveAccountActivityFilters(cleared, "orderHistory")).toBe(true);
  });
});

describe("Deposits & Withdrawals 的 Action 筛选偏好（SIGLA-833）", () => {
  it("默认 Action 为 all，且不算生效筛选", () => {
    expect(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.transfers).toEqual({ action: "all" });
    expect(hasActiveAccountActivityFilters(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "transfers")).toBe(
      false,
    );
  });

  it("合法 Action 原样保留，未知 Action 只回落该字段", () => {
    expect(
      parseAccountActivityPreferences({ version: 1, tables: { transfers: { action: "transfer" } } })
        .tables.transfers,
    ).toEqual({ action: "transfer" });
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: { transfers: { action: "vaultDeposit" }, tradeHistory: { side: "buy" } },
      }),
    ).toMatchObject({ tables: { transfers: { action: "all" }, tradeHistory: { side: "buy" } } });
  });

  it("旧持久化值 send（SIGLA-833 旧三档）回落 all，不致白屏（SIGLA-1286 AC 7）", () => {
    expect(
      parseAccountActivityPreferences({ version: 1, tables: { transfers: { action: "send" } } })
        .tables.transfers,
    ).toEqual({ action: "all" });
  });

  it("旧 payload 没有 transfers 表时补默认值并要求回写", () => {
    const legacy = serializeAccountActivityPreferences(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    const withoutTransfers = JSON.parse(legacy) as { tables: Record<string, unknown> };
    delete withoutTransfers.tables["transfers"];

    const result = readAccountActivityPreferences(stored(withoutTransfers));

    expect(result.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("Action 非 all 即生效；清空回到 all 且不动其它表", () => {
    const dirty = updateAccountActivityPreferenceTable(
      updateAccountActivityPreferenceTable(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "fundingHistory", {
        side: "sell",
      }),
      "transfers",
      { action: "withdrawal" },
    );

    expect(hasActiveAccountActivityFilters(dirty, "transfers")).toBe(true);

    const cleared = clearAccountActivityFilters(dirty, "transfers");

    expect(cleared.tables.transfers).toEqual({ action: "all" });
    expect(hasActiveAccountActivityFilters(cleared, "transfers")).toBe(false);
    expect(hasActiveAccountActivityFilters(cleared, "fundingHistory")).toBe(true);
  });
});

describe("TWAP 三子表的 Market / Type / Side 筛选偏好（SIGLA-835）", () => {
  it("默认三轴皆 all，且不算生效筛选", () => {
    expect(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.twap).toEqual({
      type: "all",
      side: "all",
      market: "all",
    });
    expect(hasActiveAccountActivityFilters(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "twap")).toBe(
      false,
    );
  });

  it("合法值原样保留；Outcomes 不是 TWAP 品类，回落 all 且不波及其它字段", () => {
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: { twap: { type: "spot", side: "sell", market: "market:perp:BTC" } },
      }).tables.twap,
    ).toEqual({ type: "spot", side: "sell", market: "market:perp:BTC" });
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: { twap: { type: "outcomes", side: "buy", market: "active" } },
      }).tables.twap,
    ).toEqual({ type: "all", side: "buy", market: "active" });
  });

  it("旧 payload 没有 twap 表时补默认值并要求回写", () => {
    const legacy = serializeAccountActivityPreferences(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    const withoutTwap = JSON.parse(legacy) as { tables: Record<string, unknown> };
    delete withoutTwap.tables["twap"];

    const result = readAccountActivityPreferences(stored(withoutTwap));

    expect(result.preferences).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    expect(result.shouldRepairStorage).toBe(true);
  });

  it.each([{ type: "perps" }, { side: "buy" }, { market: "market:spot:@107" }] as const)(
    "任一轴非 all 即生效（%o）",
    (patch) => {
      const dirty = updateAccountActivityPreferenceTable(
        DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
        "twap",
        patch,
      );
      expect(hasActiveAccountActivityFilters(dirty, "twap")).toBe(true);
    },
  );

  it("TWAP Type 守卫只放行 all / perps / spot", () => {
    expect(
      ["all", "perps", "spot", "outcomes"].map((v) =>
        isAccountActivityTwapTypeFilter(v as AccountActivityTypeFilter),
      ),
    ).toEqual([true, true, true, false]);
  });

  it("清空三轴回到 all 且不动其它表", () => {
    const dirty = updateAccountActivityPreferenceTable(
      updateAccountActivityPreferenceTable(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "transfers", {
        action: "transfer",
      }),
      "twap",
      { type: "spot", side: "sell", market: "active" },
    );

    const cleared = clearAccountActivityFilters(dirty, "twap");

    expect(cleared.tables.twap).toEqual({ type: "all", side: "all", market: "all" });
    expect(hasActiveAccountActivityFilters(cleared, "twap")).toBe(false);
    expect(hasActiveAccountActivityFilters(cleared, "transfers")).toBe(true);
  });
});

describe("Positions 表偏好（SIGLA-985）", () => {
  it("旧 payload 没有 positions 表时补默认值并要求回写", () => {
    const legacy = JSON.parse(
      serializeAccountActivityPreferences(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES),
    ) as { tables: Record<string, unknown> };
    delete legacy.tables["positions"];

    const result = readAccountActivityPreferences(stored(legacy));

    expect(result.preferences.tables.positions).toEqual({
      side: "all",
      market: "all",
      ordering: null,
    });
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("Side / Market / ordering 按字段校验：Positions 接受 positionValue，不接受历史表的列", () => {
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: {
          positions: {
            side: "sell",
            market: "market:perp:ETH",
            ordering: { column: "positionValue", direction: "desc" },
          },
        },
      }).tables.positions,
    ).toEqual({
      side: "sell",
      market: "market:perp:ETH",
      ordering: { column: "positionValue", direction: "desc" },
    });
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: { positions: { side: "long", ordering: { column: "fee", direction: "asc" } } },
      }).tables.positions,
    ).toEqual({ side: "all", market: "all", ordering: null });
  });
});

describe("Outcomes 表偏好（SIGLA-1451：排序偏好 additive，不破坏已存的 side/market）", () => {
  it("旧 payload 没有 ordering 字段时该字段回落默认值，side/market 不受影响并要求回写", () => {
    const legacy = JSON.parse(
      serializeAccountActivityPreferences(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES),
    ) as { tables: Record<string, unknown> };
    legacy.tables["outcomes"] = { side: "no", market: "all" };

    const result = readAccountActivityPreferences(stored(legacy));

    expect(result.preferences.tables.outcomes).toEqual({
      side: "no",
      market: "all",
      ordering: null,
    });
    expect(result.shouldRepairStorage).toBe(true);
  });

  it("ordering 按字段校验：Outcomes 接受 positionValue，不接受历史表才有的列", () => {
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: {
          outcomes: {
            side: "yes",
            market: "market:outcome:123",
            ordering: { column: "positionValue", direction: "asc" },
          },
        },
      }).tables.outcomes,
    ).toEqual({
      side: "yes",
      market: "market:outcome:123",
      ordering: { column: "positionValue", direction: "asc" },
    });
    expect(
      parseAccountActivityPreferences({
        version: 1,
        tables: { outcomes: { ordering: { column: "fee", direction: "asc" } } },
      }).tables.outcomes.ordering,
    ).toBeNull();
  });
});

describe("Balances Hide Small Balances 默认值（对齐官方 hyperliquid.hide_small_balances）", () => {
  it("契约默认值为开，缺键时回落为开", () => {
    expect(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.balances.hideSmallBalances).toBe(true);
    const parsed = parseAccountActivityPreferences({ version: 1, tables: { balances: {} } });

    expect(parsed.tables.balances.hideSmallBalances).toBe(true);
  });

  it("已持久化的 hideSmallBalances:false 原样生效，不迁移", () => {
    const parsed = parseAccountActivityPreferences({
      version: 1,
      tables: { balances: { hideSmallBalances: false } },
    });

    expect(parsed.tables.balances.hideSmallBalances).toBe(false);
  });
});
