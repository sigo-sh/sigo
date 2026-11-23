import { describe, expect, it } from "vitest";

import { type FillFields, type HistoricalOrderFields, type OrderFields } from "@sigla/perps";
import { Fill, HistoricalOrder, Order, PerpMarket } from "@sigla/perps/testing";

import { projectPortfolioTradingActivity } from "./projectPortfolioTradingActivity";

/** 时间列跟随应用 locale（SIGLA-656 固定档退役后不再有「不传 locale」这一档）。 */
const LOCALE = "en-US";

const ETH_MARKET = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function historicalOrder(overrides: Partial<HistoricalOrderFields> = {}): HistoricalOrder {
  return new HistoricalOrder({
    oid: 57966575932,
    coin: "ETH",
    side: "buy",
    limitPrice: "2056.2",
    size: "0.5",
    originalSize: "0.5",
    timestamp: 1_770_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    attachedTpslLegs: [],
    status: "open",
    statusTimestamp: 1_770_000_000_000,
    ...overrides,
  });
}

function openOrder(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 58948658568,
    coin: "ETH",
    side: "buy",
    limitPrice: "2000",
    size: "0.5",
    originalSize: "0.5",
    timestamp: 1_770_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

/** 触发单反例：真实 limit 1900 与 trigger 2400 恒不相等，任一格串用都会被断言抓到。 */
function triggerOpenOrder(orderType: string, side: "buy" | "sell"): Order {
  return openOrder({
    orderType,
    side,
    triggerCondition: side === "buy" ? "Price above 2400" : "Price below 2400",
    triggerPrice: "2400",
    limitPrice: "1900",
    tif: null,
  });
}

function openOrderRows(orders: ReadonlyArray<Order>) {
  return projectPortfolioTradingActivity({
    openOrders: orders,
    fills: [],
    funding: [],
    orderHistory: [],
    markets: new Map([[ETH_MARKET.coin, ETH_MARKET]]),
    locale: LOCALE,
  }).openOrders;
}

describe("projectPortfolioTradingActivity 挂单执行价语义（SIGLA-493）", () => {
  it.each([
    ["Stop Limit", "buy"],
    ["Stop Limit", "sell"],
    ["Take Profit Limit", "buy"],
    ["Take Profit Limit", "sell"],
  ] as const)("%s %s 的 price 是真实 limit，trigger 独立", (orderType, side) => {
    expect(openOrderRows([triggerOpenOrder(orderType, side)])[0]).toEqual(
      expect.objectContaining({
        price: "1,900.0",
        orderValue: "950.00 USDC",
        trigger: "2,400.0",
      }),
    );
  });

  it.each([
    ["Stop Market", "buy"],
    ["Stop Market", "sell"],
    ["Take Profit Market", "buy"],
    ["Take Profit Market", "sell"],
  ] as const)("%s %s 的 price / orderValue 是 Market，保护价不外泄", (orderType, side) => {
    expect(openOrderRows([triggerOpenOrder(orderType, side)])[0]).toEqual(
      expect.objectContaining({ price: "Market", orderValue: "Market", trigger: "2,400.0" }),
    );
  });

  it("整仓 trigger-market：price=Market、size=Close Position、orderValue=--", () => {
    const rows = openOrderRows([
      openOrder({
        orderType: "Stop Market",
        triggerCondition: "Price above 2400",
        triggerPrice: "2400",
        limitPrice: "1900",
        size: "0",
        originalSize: "0",
        reduceOnly: true,
        isPositionTpsl: true,
        tif: null,
      }),
    ]);

    expect(rows[0]).toEqual(
      expect.objectContaining({
        price: "Market",
        size: "Close Position",
        orderValue: "--",
        trigger: "2,400.0",
      }),
    );
  });

  it("普通 Limit 不回归：真实 limit、可计算 orderValue、trigger=N/A", () => {
    expect(openOrderRows([openOrder()])[0]).toEqual(
      expect.objectContaining({
        price: "2,000.0",
        orderValue: "1,000.00 USDC",
        trigger: "N/A",
      }),
    );
  });
});

describe("projectPortfolioTradingActivity", () => {
  it("按 HL 历史快照语义投影 Filled/Open、TP Market、Rejected 与 Canceled", () => {
    const rows = projectPortfolioTradingActivity({
      openOrders: [],
      fills: [],
      funding: [],
      orderHistory: [
        historicalOrder({ status: "filled", size: "0" }),
        historicalOrder(),
        historicalOrder({
          oid: 2,
          orderType: "Take Profit Market",
          side: "sell",
          size: "0.1",
          originalSize: "0.1",
          limitPrice: "2300",
          reduceOnly: true,
          triggerCondition: "Price above 2400",
          triggerPrice: "2400",
          tif: null,
          isPositionTpsl: true,
        }),
        historicalOrder({ oid: 3, status: "perpMarginRejected" }),
        historicalOrder({
          oid: 4,
          status: "reduceOnlyCanceled",
          reduceOnly: true,
          attachedTpslLegs: [
            {
              kind: "takeProfit",
              execution: "market",
              triggerCondition: "Price above 2400",
              triggerPrice: "2400",
              limitPrice: "2300",
              size: "0.5",
            },
          ],
        }),
      ],
      markets: new Map([[ETH_MARKET.coin, ETH_MARKET]]),
      locale: LOCALE,
    }).orderHistory;

    expect(rows).toEqual([
      expect.objectContaining({
        size: "--",
        filledSize: "0.5000 ETH",
        orderValue: "--",
        price: "2,056.2",
        status: "Filled",
        rawStatus: "filled",
      }),
      expect.objectContaining({
        size: "0.5000 ETH",
        filledSize: "--",
        orderValue: "1,028.10 USDC",
        price: "2,056.2",
        status: "Open",
        orderId: "57966575932",
      }),
      expect.objectContaining({
        price: "Market",
        reduceOnly: "Yes",
        triggerCondition: "Price above 2400",
        status: "Open",
      }),
      expect.objectContaining({ status: "Rejected", rawStatus: "perpMarginRejected" }),
      expect.objectContaining({
        reduceOnly: "Yes",
        tpsl: "TP",
        status: "Canceled",
        rawStatus: "reduceOnlyCanceled",
      }),
    ]);
  });
});

/**
 * 成交角色 fixture 只按 HL `crossed` 构造（跨过 spread = taker）——
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * fee 一律给同号同额，任何「按 fee 正负 / 大小反推 role」的实现都会被下面的断言抓到。
 */
function fill(overrides: Partial<FillFields> = {}): Fill {
  return new Fill({
    oid: 58948658568,
    tid: 900001,
    coin: "ETH",
    side: "buy",
    price: "2056.2",
    size: "0.5",
    timestamp: 1_770_000_000_000,
    fee: "0.51405",
    closedPnl: "0",
    hash: "0x1111111111111111111111111111111111111111111111111111111111111111",
    ...overrides,
  });
}

function tradeRows(fills: ReadonlyArray<Fill>) {
  return projectPortfolioTradingActivity({
    openOrders: [],
    fills,
    funding: [],
    orderHistory: [],
    markets: new Map([[ETH_MARKET.coin, ETH_MARKET]]),
    locale: LOCALE,
  }).tradeHistory;
}

describe("projectPortfolioTradingActivity 的成交角色（SIGLA-518）", () => {
  it("crossed=true 投影出 taker，crossed=false 投影出 maker", () => {
    const rows = tradeRows([
      fill({ tid: 1, crossed: true, timestamp: 1_770_000_002_000 }),
      fill({ tid: 2, crossed: false, timestamp: 1_770_000_001_000 }),
    ]);

    expect(rows.map((row) => row.role)).toEqual(["taker", "maker"]);
  });

  it("crossed 缺省（HL 未下发该字段）按 maker 兜底，与 Fill.role 同口径", () => {
    expect(tradeRows([fill()])[0]?.role).toBe("maker");
  });

  it("role 不随 fee 变化：同为 maker 的返佣与正费用两笔都发 maker", () => {
    const rows = tradeRows([
      fill({ tid: 3, crossed: false, fee: "-0.1", timestamp: 1_770_000_002_000 }),
      fill({ tid: 4, crossed: false, fee: "12.5", timestamp: 1_770_000_001_000 }),
    ]);

    expect(rows.map((row) => row.role)).toEqual(["maker", "maker"]);
    // 手续费保留 4 位：HL 的手续费常在 1e-3 量级，2 位会把真实费用抹成 0.00（SIGLA-517）。
    expect(rows.map((row) => row.fee)).toEqual(["-0.1000 USDC", "12.5000 USDC"]);
  });

  it("既有成交字段不回归：时间 / 市场 / 方向 / 价格 / 数量 / 成交额 / 手续费 / 已实现盈亏", () => {
    expect(tradeRows([fill({ crossed: true, closedPnl: "3.2" })])[0]).toMatchObject({
      coin: "ETH",
      direction: "Buy",
      directionSide: "long",
      price: "2,056.2",
      size: "0.5000 ETH",
      tradeValue: "1,028.10 USDC",
      fee: "0.5141 USDC",
      closedPnl: "2.6860 USDC",
      closedPnlTone: "up",
      role: "taker",
    });
  });
});
