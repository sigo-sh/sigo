import { describe, expect, it } from "vitest";

import { SpotMarket } from "../entities/SpotMarket";
import {
  computeSpotScaleLadder,
  SPOT_SCALE_MAX_ORDERS,
  SPOT_SCALE_MIN_ORDERS,
} from "./spotScaleLadder";

function makeMarket(szDecimals = 2): SpotMarket {
  return new SpotMarket({
    name: "HYPE",
    tokenIdx: 150,
    assetIndex: 1035,
    wsCoin: "@1035",
    szDecimals,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x01",
    isCanonical: false,
    isStrict: false,
  });
}

describe("computeSpotScaleLadder", () => {
  it("按均匀价格步进与线性 skew 生成 Spot children", () => {
    const ladder = computeSpotScaleLadder(
      {
        side: "buy",
        startPrice: "10",
        endPrice: "12",
        totalOrders: "3",
        sizeSkew: "2",
        totalSize: "12",
      },
      makeMarket(),
    );

    expect(ladder.valid).toBe(true);
    expect(ladder.priceStep.toString()).toBe("1");
    expect(ladder.suborders.map(({ price, size }) => [price.toString(), size.toString()])).toEqual([
      ["10", "2.66"],
      ["11", "4"],
      ["12", "5.33"],
    ]);
  });

  it("按 Spot 的 8 位价格规则与 token szDecimals 对齐", () => {
    const ladder = computeSpotScaleLadder(
      {
        side: "buy",
        startPrice: "0.1234",
        endPrice: "0.1236",
        totalOrders: "3",
        sizeSkew: "1",
        totalSize: "3.0009",
      },
      makeMarket(4),
    );

    expect(ladder.valid).toBe(true);
    expect(ladder.suborders.map(({ price }) => price.toString())).toEqual([
      "0.1234",
      "0.1235",
      "0.1236",
    ]);
    expect(ladder.suborders.map(({ size }) => size.toFixed(4))).toEqual([
      "1.0003",
      "1.0003",
      "1.0003",
    ]);
  });

  it.each([
    ["orders", { totalOrders: "1" }],
    ["range", { side: "buy", startPrice: "10", endPrice: "10" }],
    ["sizeSkew", { sizeSkew: "0" }],
    ["totalSize", { totalSize: "" }],
  ] as const)("非法 %s 字段返回对应归因", (field, overrides) => {
    const ladder = computeSpotScaleLadder(
      {
        side: "buy",
        startPrice: "10",
        endPrice: "12",
        totalOrders: "3",
        sizeSkew: "1",
        totalSize: "3",
        ...overrides,
      },
      makeMarket(),
    );

    expect(SPOT_SCALE_MIN_ORDERS).toBe(2);
    expect(ladder.valid).toBe(false);
    expect(ladder.invalidFields).toContain(field);
    expect(ladder.suborders).toEqual([]);
  });

  it("任一真实 child 低于 10 USDC 时标记 belowMinNotional", () => {
    const ladder = computeSpotScaleLadder(
      {
        side: "buy",
        startPrice: "10",
        endPrice: "12",
        totalOrders: "2",
        sizeSkew: "2",
        totalSize: "1.5",
      },
      makeMarket(),
    );

    expect(ladder.valid).toBe(true);
    expect(ladder.suborders.map(({ size }) => size.toString())).toEqual(["0.5", "1"]);
    expect(ladder.belowMinNotional).toBe(true);
  });

  it.each([String(SPOT_SCALE_MAX_ORDERS + 1), "999999999999999999999999"])(
    "拒绝超出协议账户默认 open-order 上限的 child 数 %s，不分配数组",
    (totalOrders) => {
      const ladder = computeSpotScaleLadder(
        {
          side: "buy",
          startPrice: "10",
          endPrice: "12",
          totalOrders,
          sizeSkew: "1",
          totalSize: "10000",
        },
        makeMarket(),
      );

      expect(ladder.valid).toBe(false);
      expect(ladder.invalidFields).toContain("orders");
      expect(ladder.suborders).toEqual([]);
    },
  );
});
