import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  Fill,
  fundingEventFromDto,
  HistoricalOrder,
  Order,
  PerpMarket,
} from "@sigla/perps/testing";
import { SpotMarket, SpotOpenOrder } from "@sigla/spot/testing";

import {
  ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS,
  BALANCE_SORT_COLUMNS,
  FUNDING_HISTORY_SORT_COLUMNS,
  nextAccountActivityOrdering,
  OPEN_ORDER_SORT_COLUMNS,
  ORDER_HISTORY_SORT_COLUMNS,
  OUTCOME_SORT_COLUMNS,
  POSITION_SORT_COLUMNS,
  sortAccountActivityRows,
  sortFundingHistoryRows,
  sortOpenOrderRows,
  sortOrderHistoryRows,
  sortTradeHistoryRows,
  toggleAccountActivityOrdering,
  TRADE_HISTORY_SORT_COLUMNS,
  type AccountActivitySortValue,
} from "./accountActivityOrdering";
import type {
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
  AccountOpenOrderRow,
} from "./accountActivityRows";

const market = new PerpMarket({
  coin: "TEST",
  assetIndex: 0,
  szDecimals: 2,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
});

const identity = {
  type: "perps" as const,
  side: "buy" as const,
  marketKey: "perp:TEST",
  marketLabel: "Alpha",
  market,
};

function openOrderRow(id: "low" | "high"): AccountOpenOrderRow & { readonly testId: string } {
  const isLow = id === "low";
  return {
    ...identity,
    testId: id,
    side: isLow ? "buy" : "sell",
    marketLabel: isLow ? "Alpha" : "Zulu",
    order: new Order({
      oid: isLow ? 1 : 2,
      coin: "TEST",
      side: isLow ? "buy" : "sell",
      limitPrice: isLow ? "2" : "4",
      size: isLow ? "1" : "3",
      originalSize: isLow ? "2" : "4",
      timestamp: isLow ? 1 : 2,
      reduceOnly: false,
      orderType: isLow ? "Alpha" : "Zulu",
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
    }),
  };
}

function fillRow(id: "low" | "high"): AccountFillRow & { readonly testId: string } {
  const isLow = id === "low";
  return {
    ...identity,
    testId: id,
    marketLabel: isLow ? "Alpha" : "Zulu",
    role: "maker",
    fill: new Fill({
      oid: isLow ? 1 : 2,
      tid: isLow ? 1 : 2,
      coin: "TEST",
      side: "buy",
      price: isLow ? "2" : "4",
      size: isLow ? "1" : "3",
      timestamp: isLow ? 1 : 2,
      dir: isLow ? "Alpha" : "Zulu",
      fee: isLow ? "1" : "2",
      closedPnl: isLow ? "2" : "6",
      hash: "0x1",
    }),
  };
}

function fundingRow(id: "low" | "high"): AccountFundingRow & { readonly testId: string } {
  const isLow = id === "low";
  return {
    ...identity,
    testId: id,
    id,
    side: isLow ? "buy" : "sell",
    marketLabel: isLow ? "Alpha" : "Zulu",
    event: fundingEventFromDto({
      time: isLow ? 1 : 2,
      coin: "TEST",
      usdc: isLow ? "1" : "2",
      szi: isLow ? "1" : "-2",
      fundingRate: isLow ? "0.01" : "0.02",
    }),
  };
}

function historyRow(id: "low" | "high"): AccountHistoricalOrderRow & { readonly testId: string } {
  const isLow = id === "low";
  return {
    ...identity,
    testId: id,
    side: isLow ? "buy" : "sell",
    marketLabel: isLow ? "Alpha" : "Zulu",
    order: new HistoricalOrder({
      oid: isLow ? 1 : 2,
      coin: "TEST",
      side: isLow ? "buy" : "sell",
      limitPrice: isLow ? "2" : "4",
      size: isLow ? "1" : "2",
      originalSize: isLow ? "2" : "4",
      timestamp: isLow ? 1 : 2,
      reduceOnly: false,
      orderType: isLow ? "Alpha" : "Zulu",
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      // 排序键 = 官方主状态（Canceled < Rejected），不是原始 wire 串
      status: isLow ? "canceled" : "rejected",
      statusTimestamp: isLow ? 1 : 2,
    }),
  };
}

describe("账户活动表允许排序的列", () => {
  it("逐表只发布官方确认的排序 key", () => {
    expect(OPEN_ORDER_SORT_COLUMNS).toEqual([
      "time",
      "type",
      "market",
      "direction",
      "size",
      "originalSize",
      "orderValue",
      "price",
    ]);
    expect(BALANCE_SORT_COLUMNS).toEqual([
      "asset",
      "totalBalance",
      "availableBalance",
      "usdcValue",
      "pnl",
      "contract",
    ]);
    expect(TRADE_HISTORY_SORT_COLUMNS).toEqual([
      "time",
      "market",
      "direction",
      "price",
      "size",
      "tradeValue",
      "fee",
      "closedPnl",
    ]);
    expect(FUNDING_HISTORY_SORT_COLUMNS).toEqual([
      "time",
      "market",
      "size",
      "side",
      "payment",
      "rate",
    ]);
    expect(ORDER_HISTORY_SORT_COLUMNS).toEqual([
      "time",
      "type",
      "market",
      "direction",
      "size",
      "filledSize",
      "orderValue",
      "price",
      "status",
      "orderId",
    ]);
  });

  it.each(OPEN_ORDER_SORT_COLUMNS)("Open Orders 的 %s 支持升序与降序", (column) => {
    const rows = [openOrderRow("high"), openOrderRow("low")];
    expect(
      sortOpenOrderRows(rows, { column, direction: "asc" }).map((row) => row.order.oid),
    ).toEqual([1, 2]);
    expect(
      sortOpenOrderRows(rows, { column, direction: "desc" }).map((row) => row.order.oid),
    ).toEqual([2, 1]);
  });

  it.each(TRADE_HISTORY_SORT_COLUMNS)("Trade History 的 %s 支持升序与降序", (column) => {
    const rows = [fillRow("high"), fillRow("low")];
    expect(
      sortTradeHistoryRows(rows, { column, direction: "asc" }).map((row) => row.fill.tid),
    ).toEqual([1, 2]);
    expect(
      sortTradeHistoryRows(rows, { column, direction: "desc" }).map((row) => row.fill.tid),
    ).toEqual([2, 1]);
  });

  it.each(FUNDING_HISTORY_SORT_COLUMNS)("Funding History 的 %s 支持升序与降序", (column) => {
    const rows = [fundingRow("high"), fundingRow("low")];
    expect(
      sortFundingHistoryRows(rows, { column, direction: "asc" }).map((row) => row.event.time),
    ).toEqual([1, 2]);
    expect(
      sortFundingHistoryRows(rows, { column, direction: "desc" }).map((row) => row.event.time),
    ).toEqual([2, 1]);
  });

  it.each(ORDER_HISTORY_SORT_COLUMNS)("Order History 的 %s 支持升序与降序", (column) => {
    const rows = [historyRow("high"), historyRow("low")];
    expect(
      sortOrderHistoryRows(rows, { column, direction: "asc" }).map((row) => row.order.oid),
    ).toEqual([1, 2]);
    expect(
      sortOrderHistoryRows(rows, { column, direction: "desc" }).map((row) => row.order.oid),
    ).toEqual([2, 1]);
  });
});

interface Row {
  readonly id: string;
  readonly value: AccountActivitySortValue;
}

describe("nextAccountActivityOrdering", () => {
  it("新列从升序开始，同列升序 → 降序 → 回默认", () => {
    expect(nextAccountActivityOrdering({ column: "price", direction: "desc" }, "price")).toBe(null);
    expect(nextAccountActivityOrdering(null, "price")).toEqual({
      column: "price",
      direction: "asc",
    });
    expect(nextAccountActivityOrdering({ column: "price", direction: "asc" }, "price")).toEqual({
      column: "price",
      direction: "desc",
    });
    expect(nextAccountActivityOrdering({ column: "price", direction: "desc" }, "market")).toEqual({
      column: "market",
      direction: "asc",
    });
  });
});

describe("toggleAccountActivityOrdering", () => {
  const timeDesc = ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.tradeHistory;

  it("同列只在升 / 降间翻转，没有取消态（官方两态）", () => {
    expect(
      toggleAccountActivityOrdering({ column: "price", direction: "asc" }, "price", timeDesc),
    ).toEqual({ column: "price", direction: "desc" });
    expect(
      toggleAccountActivityOrdering({ column: "price", direction: "desc" }, "price", timeDesc),
    ).toEqual({ column: "price", direction: "asc" });
  });

  it("换列从升序起（即使上一列是降序）", () => {
    expect(
      toggleAccountActivityOrdering({ column: "price", direction: "desc" }, "size", timeDesc),
    ).toEqual({ column: "size", direction: "asc" });
  });

  it("没存过排序（null）视为表默认：点默认列翻成升序，点别列从升序起", () => {
    expect(toggleAccountActivityOrdering(null, "time", timeDesc)).toEqual({
      column: "time",
      direction: "asc",
    });
    expect(toggleAccountActivityOrdering(null, "price", timeDesc)).toEqual({
      column: "price",
      direction: "asc",
    });
  });

  it("连点同列四次回到起点：升 → 降 → 升 → 降", () => {
    let ordering = toggleAccountActivityOrdering(null, "price", timeDesc);
    const directions = [ordering.direction];
    for (let click = 0; click < 3; click += 1) {
      ordering = toggleAccountActivityOrdering(ordering, "price", timeDesc);
      directions.push(ordering.direction);
    }
    expect(directions).toEqual(["asc", "desc", "asc", "desc"]);
  });
});

describe("ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS", () => {
  it("每表默认降序（官方 FINDINGS「排序」表）", () => {
    expect(ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS).toEqual({
      balances: { column: "usdcValue", direction: "desc" },
      positions: { column: "positionValue", direction: "desc" },
      outcomes: { column: "positionValue", direction: "desc" },
      openOrders: { column: "orderValue", direction: "desc" },
      twapActive: { column: "size", direction: "desc" },
      twapHistory: { column: "time", direction: "desc" },
      twapFills: { column: "time", direction: "desc" },
      chaseActive: { column: "creationTime", direction: "desc" },
      chaseHistory: { column: "time", direction: "desc" },
      tradeHistory: { column: "time", direction: "desc" },
      fundingHistory: { column: "time", direction: "desc" },
      orderHistory: { column: "time", direction: "desc" },
    });
  });

  it("持久化表的默认列都是偏好契约允许的排序 key（否则 parse 会把它丢掉）", () => {
    expect(BALANCE_SORT_COLUMNS).toContain(ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.balances.column);
    expect(POSITION_SORT_COLUMNS).toContain(ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.positions.column);
    expect(OUTCOME_SORT_COLUMNS).toContain(ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.outcomes.column);
    expect(OPEN_ORDER_SORT_COLUMNS).toContain(ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.openOrders.column);
    expect(TRADE_HISTORY_SORT_COLUMNS).toContain(
      ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.tradeHistory.column,
    );
    expect(FUNDING_HISTORY_SORT_COLUMNS).toContain(
      ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.fundingHistory.column,
    );
    expect(ORDER_HISTORY_SORT_COLUMNS).toContain(
      ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.orderHistory.column,
    );
  });
});

describe("sortAccountActivityRows", () => {
  const rows: ReadonlyArray<Row> = [
    { id: "high-a", value: new BigNumber("9007199254740993.0000000001") },
    { id: "missing", value: null },
    { id: "low", value: new BigNumber("9007199254740993") },
    { id: "high-b", value: new BigNumber("9007199254740993.0000000001") },
  ];

  it("BigNumber 双向精确排序、缺失值始终置后且相等项稳定", () => {
    expect(sortAccountActivityRows(rows, "asc", (row) => row.value).map((row) => row.id)).toEqual([
      "low",
      "high-a",
      "high-b",
      "missing",
    ]);
    expect(sortAccountActivityRows(rows, "desc", (row) => row.value).map((row) => row.id)).toEqual([
      "high-a",
      "high-b",
      "low",
      "missing",
    ]);
  });

  it("数字 identity 与文本使用确定性排序", () => {
    const identities = [
      { id: "second", value: 20 },
      { id: "first", value: 3 },
    ];
    const labels = [
      { id: "z", value: "Zulu" },
      { id: "a", value: "Alpha" },
    ];

    expect(
      sortAccountActivityRows(identities, "asc", (row) => row.value).map((row) => row.id),
    ).toEqual(["first", "second"]);
    expect(sortAccountActivityRows(labels, "asc", (row) => row.value).map((row) => row.id)).toEqual(
      ["a", "z"],
    );
  });
});

describe("sortOpenOrderRows — orderValue / direction 与官方比较器同口径（SIGLA-1240）", () => {
  const SOL = new PerpMarket({
    coin: "SOL",
    assetIndex: 5,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
  });
  const ETH_SPOT = new SpotMarket({
    name: "ETH",
    tokenIdx: 4,
    assetIndex: 1,
    wsCoin: "@1",
    szDecimals: 4,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0xabc",
    isCanonical: false,
    isStrict: true,
  });

  const perpIdentity = {
    type: "perps" as const,
    marketKey: "perp:SOL",
    marketLabel: "SOL-USD",
    market: SOL,
  };
  const spotIdentity = {
    type: "spot" as const,
    marketKey: "spot:@1",
    marketLabel: "ETH/USDC",
    market: ETH_SPOT,
  };

  function perpOpenOrderRow(
    id: number,
    overrides: Partial<ConstructorParameters<typeof Order>[0]> = {},
  ): AccountOpenOrderRow {
    return {
      ...perpIdentity,
      side: overrides.side ?? "buy",
      order: new Order({
        oid: id,
        coin: "SOL",
        side: "buy",
        limitPrice: "100",
        size: "1",
        originalSize: "1",
        timestamp: id,
        reduceOnly: false,
        orderType: "Limit",
        triggerCondition: "N/A",
        triggerPrice: "0",
        tif: "Gtc",
        isPositionTpsl: false,
        ...overrides,
      }),
    };
  }

  function spotOpenOrderRow(
    id: number,
    side: "buy" | "sell",
    limitPx: string,
  ): AccountOpenOrderRow {
    return {
      ...spotIdentity,
      side,
      order: new SpotOpenOrder({
        oid: id,
        coin: "@1",
        side,
        limitPx,
        sz: "1",
        origSz: "1",
        timestamp: id,
        orderType: "Limit",
      }),
    };
  }

  it("Order Value 升序：触发市价单（Market）与整仓 TP/SL（--）按隐含名义额穿插在数值行之间", () => {
    // 数值行：50（纯 perps limit）；Market 行：limitPx(保护价) 20 × origSz 2 = 40（穿插在 0 与 50 之间）；
    // 整仓 TP/SL：origSz=0 → 0（升序最前）；spot 数值行：limitPx 30 × origSz 1 = 30。
    const numericRow = perpOpenOrderRow(1, { limitPrice: "50", size: "1", originalSize: "1" });
    const marketRow = perpOpenOrderRow(2, {
      orderType: "Stop Market",
      triggerCondition: "Price above 25",
      triggerPrice: "25",
      limitPrice: "20",
      size: "2",
      originalSize: "2",
      reduceOnly: true,
    });
    const positionTpslRow = perpOpenOrderRow(3, {
      orderType: "Take Profit Market",
      triggerCondition: "Price above 60",
      triggerPrice: "60",
      limitPrice: "9999",
      size: "0",
      originalSize: "0",
      reduceOnly: true,
      isPositionTpsl: true,
    });
    const spotRow = spotOpenOrderRow(4, "sell", "30");
    const rows = [numericRow, marketRow, positionTpslRow, spotRow];

    expect(
      sortOpenOrderRows(rows, { column: "orderValue", direction: "asc" }).map(
        (row) => row.order.oid,
      ),
    ).toEqual([3, 4, 2, 1]);
    expect(
      sortOpenOrderRows(rows, { column: "orderValue", direction: "desc" }).map(
        (row) => row.order.oid,
      ),
    ).toEqual([1, 2, 4, 3]);
  });

  it("Direction 升序按显示文案字典序：Buy < Close Long < Close Short < Long < Sell < Short，同文案不被拆段", () => {
    const long1 = perpOpenOrderRow(1, { side: "buy" });
    const long2 = perpOpenOrderRow(2, { side: "buy" });
    const short1 = perpOpenOrderRow(3, { side: "sell" });
    const closeLong = perpOpenOrderRow(4, { side: "sell", reduceOnly: true });
    const closeShort = perpOpenOrderRow(5, { side: "buy", reduceOnly: true });
    const spotBuy = spotOpenOrderRow(6, "buy", "10");
    const spotSell = spotOpenOrderRow(7, "sell", "10");
    const rows = [long1, long2, short1, closeLong, closeShort, spotBuy, spotSell];

    expect(
      sortOpenOrderRows(rows, { column: "direction", direction: "asc" }).map(
        (row) => row.order.oid,
      ),
    ).toEqual([6, 4, 5, 1, 2, 7, 3]);
  });
});
