import { describe, expect, it } from "vitest";

import { Order, type OrderFields } from "../../../domain/entities/Order";
import { toCancelSpecs } from "./openOrdersSelectors";

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "ETH",
    side: "sell",
    limitPrice: "2000",
    size: "0.1",
    originalSize: "0.1",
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

describe("toCancelSpecs — 构造批量撤单入参", () => {
  it("每个有 market 的单 → {market, oid}", () => {
    const byCoin = new Map([["ETH", { assetIndex: 4 } as never]]);
    const specs = toCancelSpecs([order({ oid: 7, coin: "ETH" })], byCoin);
    expect(specs).toEqual([{ market: { assetIndex: 4 }, oid: 7 }]);
  });

  it("coin 无对应 market → 丢弃（不可撤）", () => {
    const byCoin = new Map([["ETH", { assetIndex: 4 } as never]]);
    const specs = toCancelSpecs(
      [order({ oid: 7, coin: "ETH" }), order({ oid: 8, coin: "DOGE" })],
      byCoin,
    );
    expect(specs.map((s) => s.oid)).toEqual([7]);
  });
});
