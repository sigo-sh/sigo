import { describe, expect, it } from "vitest";

import { SpotMarket, SpotOpenOrder } from "@sigla/spot/testing";

import { toSpotChartOrderLines } from "./spotChartOrderLines";

const market = new SpotMarket({
  name: "PURR",
  quote: "USDC",
  wsCoin: "PURR/USDC",
  assetIndex: 0,
  tokenIdx: 1,
  quoteTokenIdx: 0,
  szDecimals: 0,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  isCanonical: true,
  isStrict: false,
});

function order(oid: number, coin: string, side: "buy" | "sell" = "buy") {
  return new SpotOpenOrder({
    oid,
    coin,
    side,
    limitPx: "2.5",
    sz: "5",
    origSz: "5",
    timestamp: 1,
    orderType: "Limit",
  });
}

describe("spot 挂单线投影", () => {
  it("只投影当前协议 coin，标签/数量精度与买卖 tone 同 perps", () => {
    expect(
      toSpotChartOrderLines(
        [order(42, "PURR/USDC"), order(43, "PURR/USDC", "sell"), order(44, "@1")],
        market,
        "4.6024",
        () => true,
      ),
    ).toEqual([
      {
        id: "42",
        price: "2.5000",
        qty: "5",
        label: "Limit 2.5000 N/A",
        tone: "buy",
        editable: false,
        cancellable: true,
      },
      {
        id: "43",
        price: "2.5000",
        qty: "5",
        label: "Limit 2.5000 N/A",
        tone: "sell",
        editable: false,
        cancellable: true,
      },
    ]);
  });

  it("未授权/pending 的逐行裁决只禁用 ✕，所有线都不可拖动", () => {
    const lines = toSpotChartOrderLines(
      [order(42, "PURR/USDC"), order(43, "PURR/USDC")],
      market,
      "4.6024",
      (oid) => oid !== 42,
    );
    expect(lines.map(({ editable, cancellable }) => ({ editable, cancellable }))).toEqual([
      { editable: false, cancellable: false },
      { editable: false, cancellable: true },
    ]);
  });
});
