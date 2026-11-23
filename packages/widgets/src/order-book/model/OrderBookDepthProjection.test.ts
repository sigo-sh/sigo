import { describe, expect, it } from "vitest";

import { levelAvgPrice, projectOrderBookDepth } from "./OrderBookDepthProjection";

describe("projectOrderBookDepth", () => {
  it("保留服务端价格与档位，只派生累计 size 和 quote total", () => {
    expect(
      projectOrderBookDepth([
        { px: "1881.2500", sz: "2", hasMarker: true },
        { px: "1881.1000", sz: "3" },
      ]),
    ).toEqual([
      {
        px: "1881.2500",
        sz: "2",
        hasMarker: true,
        total: "2",
        totalQuote: "3762.5",
      },
      { px: "1881.1000", sz: "3", total: "5", totalQuote: "9405.8" },
    ]);
  });

  it("非法行被跳过且不会污染后续累计值", () => {
    expect(
      projectOrderBookDepth([
        { px: "100", sz: "1" },
        { px: "bad", sz: "2" },
        { px: "99", sz: "bad" },
        { px: "98", sz: "3" },
      ]),
    ).toEqual([
      { px: "100", sz: "1", total: "1", totalQuote: "100" },
      { px: "98", sz: "3", total: "4", totalQuote: "394" },
    ]);
  });

  it("累计加权均价全程使用 BigNumber，空深度不除零", () => {
    expect(levelAvgPrice({ total: "3", totalQuote: "300.09" }).toFixed()).toBe("100.03");
    expect(levelAvgPrice({ total: "0", totalQuote: "0" }).toFixed()).toBe("0");
  });
});
