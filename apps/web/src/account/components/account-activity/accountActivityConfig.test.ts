import { describe, expect, it } from "vitest";

import type { AccountActivityPreferences } from "@sigla/portfolio";
import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/testing";

import {
  defaultActivityTabFor,
  effectiveAccountActivityPreferences,
  historyRowLimitOf,
  offersActiveMarket,
  ownAccountActivityConfig,
  type AccountActivityConfig,
} from "./accountActivityConfig";

describe("defaultActivityTabFor（SIGLA-1267：交易页按市场类型分叉）", () => {
  it.each([
    ["trade", "spot", "balances"],
    ["trade", "perp", "positions"],
    ["trade", "outcome", "positions"],
  ] as const)("host=%s kind=%s → %s", (host, kind, expected) => {
    expect(defaultActivityTabFor(host, kind)).toBe(expected);
  });

  it.each(["perp", "spot", "outcome"] as const)(
    "Portfolio 首屏恒 Positions，不随 kind 分叉（SIGLA-165/SIGLA-1288 已裁决）",
    (kind) => {
      expect(defaultActivityTabFor("portfolio", kind)).toBe("positions");
    },
  );
});

const FILTERED: AccountActivityPreferences = {
  ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  tables: {
    ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
    balances: { asset: "active", hideSmallBalances: true, ordering: null },
    openOrders: {
      type: "spot",
      side: "buy",
      market: "market:BTC",
      ordering: { column: "price", direction: "asc" },
    },
    tradeHistory: {
      type: "perps",
      side: "sell",
      role: "maker",
      market: "active",
      aggregate: true,
      ordering: null,
    },
  },
};

describe("effectiveAccountActivityPreferences", () => {
  it("当前账户配置挂了全部控件：偏好原样生效", () => {
    expect(
      effectiveAccountActivityPreferences(
        FILTERED,
        ownAccountActivityConfig("perp", "trade"),
        DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      ),
    ).toEqual(FILTERED);
  });

  it("没挂控件的筛选轴回落默认（不筛），ordering 保留", () => {
    const config: AccountActivityConfig = {
      mode: "readOnly",
      activeMarketTabs: ["balances"],
      tabs: [
        { tab: "balances", controls: ["asset"] },
        { tab: "orders", controls: ["side"] },
      ],
    };

    const { tables } = effectiveAccountActivityPreferences(
      FILTERED,
      config,
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
    );

    expect(tables.balances).toEqual({ asset: "active", hideSmallBalances: true, ordering: null });
    expect(tables.openOrders).toEqual({
      type: "all",
      side: "buy",
      market: "all",
      ordering: { column: "price", direction: "asc" },
    });
    expect(tables.tradeHistory).toEqual({
      ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory,
      ordering: null,
    });
  });
});

/** 偏好里存着各表的 Market = Active（交易页选的）。 */
const ACTIVE_MARKETS: AccountActivityPreferences = {
  ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  tables: {
    ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
    balances: { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.balances, asset: "active" },
    positions: { side: "sell", market: "active", ordering: null },
    twap: { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.twap, market: "active" },
    openOrders: { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.openOrders, market: "active" },
    tradeHistory: { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory, market: "active" },
    fundingHistory: {
      ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.fundingHistory,
      market: "active",
    },
    orderHistory: { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.orderHistory, market: "active" },
  },
};

/** Market 下拉挂在这些 tab 上（交易页 / Portfolio 同一份控件）。 */
const MARKET_TABS = [
  "balances",
  "positions",
  "orders",
  "twap",
  "tradeHistory",
  "funding",
  "orderHistory",
] as const;

describe("Market「Active」按宿主提供", () => {
  it.each([
    ["perp", true, true],
    ["spot", false, true],
    ["outcome", false, false],
  ] as const)(
    "%s 交易页：Positions / Funding History 提供 %s、TWAP 提供 %s",
    (kind, perpOnly, twap) => {
      const config = ownAccountActivityConfig(kind, "trade");

      // 只有永续的表：资金费只有永续，现货 / outcome 页选 Active 必空，故只永续页提供。
      expect(offersActiveMarket(config, "positions")).toBe(perpOnly);
      expect(offersActiveMarket(config, "funding")).toBe(perpOnly);
      expect(offersActiveMarket(config, "twap")).toBe(twap);
      // 其余表各交易页都提供（现货 / outcome 页的 Active 指向当前现货 / outcome 市场）。
      for (const tab of ["balances", "orders", "tradeHistory", "orderHistory"] as const) {
        expect(offersActiveMarket(config, tab)).toBe(true);
      }
    },
  );

  it.each(["perp", "spot", "outcome"] as const)(
    "Portfolio（%s）：所有表都不提供 Active，存着的 active 就地按 All 生效",
    (kind) => {
      const config = ownAccountActivityConfig(kind, "portfolio");

      for (const tab of MARKET_TABS) expect(offersActiveMarket(config, tab)).toBe(false);
      const { tables } = effectiveAccountActivityPreferences(
        ACTIVE_MARKETS,
        config,
        DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
      );
      expect([
        tables.balances.asset,
        tables.positions.market,
        tables.openOrders.market,
        tables.twap.market,
        tables.tradeHistory.market,
        tables.fundingHistory.market,
        tables.orderHistory.market,
      ]).toEqual(["all", "all", "all", "all", "all", "all", "all"]);
      // 只按 All 生效，不改写存储（回交易页仍是 Active）。
      expect(ACTIVE_MARKETS.tables.openOrders.market).toBe("active");
    },
  );

  it("不提供 Active 的宿主：残留的 active 就地按 All 生效，其余轴与存储不动", () => {
    const { tables } = effectiveAccountActivityPreferences(
      ACTIVE_MARKETS,
      ownAccountActivityConfig("outcome", "trade"),
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
    );

    expect(tables.positions).toEqual({ side: "sell", market: "all", ordering: null });
    expect(tables.twap.market).toBe("all");
    expect(tables.fundingHistory.market).toBe("all");
    expect(tables.openOrders.market).toBe("active");
    expect(ACTIVE_MARKETS.tables.positions.market).toBe("active");
  });

  it("提供 Active 的宿主：active 原样生效", () => {
    const { tables } = effectiveAccountActivityPreferences(
      ACTIVE_MARKETS,
      ownAccountActivityConfig("perp", "trade"),
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
    );

    expect(tables.positions.market).toBe("active");
    expect(tables.twap.market).toBe("active");
    expect(tables.fundingHistory.market).toBe("active");
  });

  it("vault 等只读宿主缺省不提供 Active：挂了 Market 控件也按 All 生效（没有当前市场，不再把表筛空）", () => {
    const config: AccountActivityConfig = {
      mode: "readOnly",
      tabs: [
        { tab: "positions", controls: ["side", "market"] },
        { tab: "orders", controls: ["type", "side", "market"] },
      ],
    };

    const { tables } = effectiveAccountActivityPreferences(
      ACTIVE_MARKETS,
      config,
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
    );

    expect(offersActiveMarket(config, "orders")).toBe(false);
    expect(tables.positions.market).toBe("all");
    expect(tables.openOrders.market).toBe("all");
  });
});

describe("历史表底部链接按宿主", () => {
  it("交易页：View All + Export；Portfolio：只 Export；只读宿主不配", () => {
    expect(ownAccountActivityConfig("spot", "trade").historyFooter).toEqual({
      viewAll: true,
      export: true,
    });
    expect(ownAccountActivityConfig("perp", "portfolio").historyFooter).toEqual({
      viewAll: false,
      export: true,
    });
  });
});

describe("历史表窗口 / 分页 / Funding 读范围按宿主（SIGLA-1248）", () => {
  it("交易页：30 行窗口、不分页、Funding 只读最近一页", () => {
    const config = ownAccountActivityConfig("perp", "trade");
    expect(historyRowLimitOf(config)).toBe(30);
    expect(config.historyPageSize).toBeUndefined();
    expect(config.fundingScope).toBeUndefined();
  });

  it("Portfolio：不截断、25 行/页、Funding 全量", () => {
    const config = ownAccountActivityConfig("perp", "portfolio");
    expect(historyRowLimitOf(config)).toBeUndefined();
    expect(config.historyPageSize).toBe(25);
    expect(config.fundingScope).toBe("all");
  });
});
