import { describe, expect, it, vi } from "vitest";

import { Fill, PerpMarket } from "@sigla/perps/testing";
import type { AccountActivityPreferences, AccountFillRow } from "@sigla/portfolio";
import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/testing";

import type { AccountActivityData } from "./accountActivityData";
import { projectAccountActivityTables } from "./accountActivityTableProjections";

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function fillRow(tid: number, side: "buy" | "sell"): AccountFillRow {
  const fill = new Fill({
    oid: tid,
    tid,
    coin: "ETH",
    side,
    price: "2700",
    size: "0.1",
    timestamp: 1_000 + tid,
    fee: "0",
    closedPnl: "0",
    hash: `0x${String(tid)}`,
  });
  return {
    type: "perps",
    side,
    marketKey: "perp:ETH",
    marketLabel: "ETH-USDC",
    role: fill.role,
    fill,
    market: ETH,
  };
}

/** 40 笔成交，tid 1…40（上游按时间升序给）：奇数买、偶数卖。 */
function activity(): AccountActivityData["activity"] {
  return {
    activeMarketKey: "perp:ETH",
    activeAssetKey: undefined,
    activeAssetKeys: undefined,
    activeOutcomePositionMarketKey: undefined,
    openOrders: [],
    fills: Array.from({ length: 40 }, (_, index) =>
      fillRow(index + 1, index % 2 === 0 ? "buy" : "sell"),
    ),
    fundings: [],
    historicalOrders: [],
    openOrdersRead: { kind: "ready", rows: [] } as const,
    tradeHistoryRead: { kind: "ready", rows: [] } as const,
    fundingHistoryRead: { kind: "ready", rows: [] } as const,
    orderHistoryRead: { kind: "ready", rows: [] } as const,
  };
}

const SELL_ONLY: AccountActivityPreferences = {
  ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  tables: {
    ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
    tradeHistory: { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory, side: "sell" },
  },
};

function tablesOf(preferences: AccountActivityPreferences) {
  return projectAccountActivityTables(activity(), preferences, {
    historyRowLimit: 30,
    clearFilters: vi.fn(),
  });
}

describe("projectAccountActivityTables 导出行", () => {
  it("Trade History 导出 = 筛选后全部已加载行、按有效排序（表默认 Time 降序），不受 30 行窗口截断", () => {
    const tables = tablesOf(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);

    expect(tables.tradeHistory.rows).toHaveLength(30);
    const exported = tables.tradeHistory.exportRows().map((row) => row.fill.tid);
    expect(exported).toHaveLength(40);
    expect(exported.slice(0, 3)).toEqual([40, 39, 38]);
    // 窗口内的行就是导出的前 30 行：同一份排序。
    expect(tables.tradeHistory.rows.map((row) => row.fill.tid)).toEqual(exported.slice(0, 30));
  });

  it("导出行吃当前筛选（Side = Short/Sell 只导卖单）", () => {
    const tables = tablesOf(SELL_ONLY);

    const exported = tables.tradeHistory.exportRows();
    expect(exported).toHaveLength(20);
    expect(exported.every((row) => row.side === "sell")).toBe(true);
  });
});
