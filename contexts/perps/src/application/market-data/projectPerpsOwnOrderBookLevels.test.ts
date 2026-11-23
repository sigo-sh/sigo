import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { Order, type OrderFields } from "../../domain/entities/Order";
import {
  hasPerpsOwnOrderAtLevel,
  projectPerpsOwnOrderBookLevels,
} from "./projectPerpsOwnOrderBookLevels";

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "ETH",
    side: "buy",
    limitPrice: "2000",
    size: "1",
    originalSize: "1",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

describe("projectPerpsOwnOrderBookLevels", () => {
  it("按 bid floor 把七张挂单归并成三个档位", () => {
    const levels = projectPerpsOwnOrderBookLevels({
      orders: ["2000", "2001", "2300", "2325", "2350", "2375", "2400"].map((limitPrice, index) =>
        order({ oid: index, limitPrice }),
      ),
      coin: "ETH",
      groupingStep: new BigNumber("100"),
    });

    expect(levels.map((level) => `${level.side}:${level.price.toFixed()}`)).toEqual([
      "bid:2000",
      "bid:2300",
      "bid:2400",
    ]);
  });

  it("ask ceil 与 bid floor 保持 side 身份并按同侧档位去重", () => {
    const levels = projectPerpsOwnOrderBookLevels({
      orders: [
        order({ oid: 1, side: "buy", limitPrice: "2325" }),
        order({ oid: 2, side: "sell", limitPrice: "2325" }),
        order({ oid: 3, side: "sell", limitPrice: "2375" }),
      ],
      coin: "ETH",
      groupingStep: new BigNumber("100"),
    });

    expect(levels.map((level) => `${level.side}:${level.price.toFixed()}`)).toEqual([
      "bid:2300",
      "ask:2400",
    ]);
  });

  it("过滤其他市场、零剩余量与 trigger orders", () => {
    const levels = projectPerpsOwnOrderBookLevels({
      orders: [
        order({ oid: 1, coin: "BTC" }),
        order({ oid: 2, size: "0" }),
        order({ oid: 3, triggerCondition: "Price above 2100", triggerPrice: "2100" }),
        order({ oid: 4, limitPrice: "2050" }),
      ],
      coin: "ETH",
      groupingStep: new BigNumber("100"),
    });

    expect(levels.map((level) => level.price.toFixed())).toEqual(["2000"]);
  });

  it("按 BigNumber 数值身份命中服务端尾零价格且 side 不串", () => {
    const levels = projectPerpsOwnOrderBookLevels({
      orders: [order({ limitPrice: "2001" })],
      coin: "ETH",
      groupingStep: new BigNumber("100"),
    });

    expect(hasPerpsOwnOrderAtLevel(levels, "bid", "2000.0000")).toBe(true);
    expect(hasPerpsOwnOrderAtLevel(levels, "ask", "2000")).toBe(false);
  });
});

describe("projectPerpsOwnOrderBookLevels grouping 变化", () => {
  const orders = ["2001", "2325"].map((limitPrice, index) => order({ oid: index, limitPrice }));

  it("同一批挂单换 grouping 后重新分桶，旧档不再命中", () => {
    const coarse = projectPerpsOwnOrderBookLevels({
      orders,
      coin: "ETH",
      groupingStep: new BigNumber("100"),
    });
    const fine = projectPerpsOwnOrderBookLevels({
      orders,
      coin: "ETH",
      groupingStep: new BigNumber("1"),
    });

    expect(coarse.map((level) => level.price.toFixed())).toEqual(["2000", "2300"]);
    expect(fine.map((level) => level.price.toFixed())).toEqual(["2001", "2325"]);
    // 反证：细档下 2000/2300 这两个旧桶必须落空，marker 不能靠 raw limitPx 精确匹配去续命。
    expect(hasPerpsOwnOrderAtLevel(fine, "bid", "2000")).toBe(false);
    expect(hasPerpsOwnOrderAtLevel(fine, "bid", "2300")).toBe(false);
  });

  it("groupingStep 非正或非有限时不产出任何档位", () => {
    expect(
      projectPerpsOwnOrderBookLevels({ orders, coin: "ETH", groupingStep: new BigNumber("0") }),
    ).toEqual([]);
    expect(
      projectPerpsOwnOrderBookLevels({ orders, coin: "ETH", groupingStep: new BigNumber("abc") }),
    ).toEqual([]);
  });
});
