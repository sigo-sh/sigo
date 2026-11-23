import { describe, expect, it } from "vitest";

import { Order, type OrderFields } from "../../domain/entities/Order";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import {
  getPositionTpslSummary,
  isPositionTpslOrder,
  toFixedPositionTpslCancelSpecs,
  toWholePositionTpslCancelSpecs,
  wholePositionTpslDraftFromOrders,
} from "./positionTpslSelectors";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 3,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "BTC",
    side: "sell",
    limitPrice: "54000",
    size: "0",
    originalSize: "0",
    timestamp: 1,
    reduceOnly: true,
    orderType: "Stop Market",
    triggerCondition: "Price below 55000",
    triggerPrice: "55000",
    tif: null,
    isPositionTpsl: true,
    ...overrides,
  });
}

describe("isPositionTpslOrder", () => {
  it("fixed-size TP/SL 即使 isPositionTpsl=false 仍识别，独立 trigger 不识别", () => {
    expect(
      isPositionTpslOrder(
        order({
          isPositionTpsl: false,
          size: "0.2",
          originalSize: "0.2",
          orderType: "Take Profit Market",
        }),
      ),
    ).toBe(true);
    expect(isPositionTpslOrder(order({ isPositionTpsl: false, reduceOnly: false }))).toBe(false);
  });
});

describe("getPositionTpslSummary", () => {
  it("触发价逐值补尾零到该价的展示位数（SIGLA-1227：6.0000 / 15.000 / 3,500.0）", () => {
    const avax = new PerpMarket({
      coin: "AVAX",
      assetIndex: 7,
      szDecimals: 2,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const eth = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    const avaxSummary = getPositionTpslSummary(
      [
        order({ coin: "AVAX", oid: 1, orderType: "Take Profit Market", triggerPrice: "6" }),
        order({ coin: "AVAX", oid: 2, triggerPrice: "15" }),
      ],
      "AVAX",
      avax,
    );
    expect([avaxSummary.wholeTp, avaxSummary.wholeSl]).toEqual(["6.0000", "15.000"]);
    const ethSummary = getPositionTpslSummary(
      [order({ coin: "ETH", orderType: "Take Profit Market", triggerPrice: "3500" })],
      "ETH",
      eth,
    );
    expect(ethSummary.wholeTp).toBe("3,500.0");
  });

  it("整仓 TP/SL 显示触发价；fixed-size 只显示计数", () => {
    const summary = getPositionTpslSummary(
      [
        order({
          oid: 11,
          orderType: "Take Profit Market",
          triggerCondition: "Price above 66000",
          triggerPrice: "66000",
        }),
        order({ oid: 12, triggerPrice: "55000" }),
        order({
          oid: 13,
          size: "0.2",
          originalSize: "0.2",
          orderType: "Take Profit Market",
          triggerPrice: "67000",
        }),
        order({ oid: 14, size: "0.1", originalSize: "0.1", triggerPrice: "54000" }),
      ],
      "BTC",
      market,
    );

    expect(summary).toEqual({
      wholeTp: "66,000",
      wholeSl: "55,000",
      fixedTpCount: 1,
      fixedSlCount: 1,
      fixedOrders: [
        {
          oid: 13,
          kind: "tp",
          orderType: "market",
          triggerPrice: "67,000",
          limitPrice: undefined,
          size: "0.200 BTC",
        },
        {
          oid: 14,
          kind: "sl",
          orderType: "market",
          triggerPrice: "54,000",
          limitPrice: undefined,
          size: "0.100 BTC",
        },
      ],
    });
  });

  it("忽略非当前 coin、非触发单、非 reduceOnly TP/SL 触发单", () => {
    const summary = getPositionTpslSummary(
      [
        order({ coin: "ETH", triggerPrice: "66000" }),
        order({ triggerCondition: "N/A", triggerPrice: "0", orderType: "Limit" }),
        order({ reduceOnly: false, triggerPrice: "65000" }),
        order({ orderType: "Limit", triggerCondition: "Price above 65000" }),
      ],
      "BTC",
      market,
    );

    expect(summary).toEqual({
      wholeTp: undefined,
      wholeSl: undefined,
      fixedTpCount: 0,
      fixedSlCount: 0,
      fixedOrders: [],
    });
  });

  it("展示 HL 返回 isPositionTpsl=false 的 reduceOnly TP/SL 触发单", () => {
    const summary = getPositionTpslSummary(
      [
        order({
          oid: 21,
          isPositionTpsl: false,
          reduceOnly: true,
          orderType: "Take Profit Market",
          triggerCondition: "Price above 66000",
          triggerPrice: "66000",
          size: "0.2",
          originalSize: "0.2",
        }),
        order({
          oid: 22,
          isPositionTpsl: false,
          reduceOnly: true,
          orderType: "Stop Market",
          triggerCondition: "Price below 55000",
          triggerPrice: "55000",
          size: "0.2",
          originalSize: "0.2",
        }),
      ],
      "BTC",
      market,
    );

    expect(summary).toMatchObject({
      fixedTpCount: 1,
      fixedSlCount: 1,
    });
  });
});

describe("toWholePositionTpslCancelSpecs", () => {
  it("只把当前 coin 的整仓 TP/SL 转为 cancel specs", () => {
    const specs = toWholePositionTpslCancelSpecs(
      [
        order({ oid: 11, size: "0", originalSize: "0" }),
        order({ oid: 12, size: "0.2", originalSize: "0.2" }),
        order({ oid: 13, coin: "ETH", size: "0", originalSize: "0" }),
      ],
      market,
    );

    expect(specs).toEqual([{ market, oid: 11 }]);
  });
});

describe("toFixedPositionTpslCancelSpecs", () => {
  it("只把当前 coin 的 fixed-size TP/SL 转为 cancel specs", () => {
    const specs = toFixedPositionTpslCancelSpecs(
      [
        order({ oid: 11, size: "0", originalSize: "0" }),
        order({ oid: 12, size: "0.2", originalSize: "0.2" }),
        order({ oid: 13, coin: "ETH", size: "0.2", originalSize: "0.2" }),
        order({ oid: 14, size: "0.2", originalSize: "0.2", orderType: "Limit" }),
      ],
      market,
    );

    expect(specs).toEqual([{ market, oid: 12 }]);
  });
});

describe("wholePositionTpslDraftFromOrders", () => {
  it("从整仓 TP/SL 还原弹窗草稿；fixed-size 不参与预填", () => {
    const restored = wholePositionTpslDraftFromOrders(
      [
        order({
          oid: 11,
          orderType: "Take Profit Market",
          triggerCondition: "Price above 66000",
          triggerPrice: "66000",
          limitPrice: "59400",
        }),
        order({
          oid: 12,
          orderType: "Stop Limit",
          triggerCondition: "Price below 55000",
          triggerPrice: "55000",
          limitPrice: "54500",
        }),
        order({
          oid: 13,
          size: "0.1",
          originalSize: "0.1",
          orderType: "Take Profit Limit",
          triggerPrice: "67000",
          limitPrice: "66800",
        }),
      ],
      "BTC",
    );

    expect(restored).toEqual({
      mode: "entire",
      fixedSize: "",
      tp: { enabled: true, orderType: "market", triggerPrice: "66000", limitPrice: "" },
      sl: { enabled: true, orderType: "limit", triggerPrice: "55000", limitPrice: "54500" },
    });
  });
});
