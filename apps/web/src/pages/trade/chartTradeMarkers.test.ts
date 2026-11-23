import { describe, expect, it } from "vitest";

import { Fill } from "@sigla/perps/testing";
import { SpotFill } from "@sigla/spot/testing";

import { toChartTradeMarkers } from "./chartTradeMarkers";

const format = (dir: string, size: string, price: string) => `${dir}: ${size} at ${price}`;
const fields = {
  oid: 62034283946,
  tid: 7,
  coin: "ETH",
  side: "buy" as const,
  timestamp: 1791339070000,
  price: "2613.0772",
  size: "0.2000",
  dir: "Close Short",
  fee: "0",
  closedPnl: "0",
  hash: "0xabc",
  crossed: true,
};

it("服务端原串逐字映射，不再按 oid 合并、计算或舍到 tick", () => {
  const fills = [
    new Fill(fields),
    new Fill({
      ...fields,
      tid: 8,
      timestamp: 1791339071000,
      price: "2689.6354545455",
      size: "0.011",
      dir: "Close Long",
    }),
  ];
  const result = toChartTradeMarkers(fills, format);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    time: 1791339070,
    side: "buy",
    text: "Close Short: 0.2000 at 2613.0772",
  });
  expect(result[1]?.text).toBe("Close Long: 0.011 at 2689.6354545455");
  expect(result[0]?.id).not.toBe(result[1]?.id);
});

describe("spot", () => {
  it("不丢 wire 的尾零，Buy/Sell 使用读模型方向", () => {
    const result = toChartTradeMarkers(
      [
        new SpotFill({
          ...fields,
          coin: "PURR/USDC",
          dir: "Buy",
          size: "4.0",
          price: "4.6252",
          feeToken: "USDC",
        }),
        new SpotFill({
          ...fields,
          coin: "PURR/USDC",
          side: "sell",
          dir: "Sell",
          size: "3.0",
          price: "4.5795",
          feeToken: "USDC",
        }),
      ],
      format,
    );
    expect(result.map((mark) => mark.text)).toEqual(["Buy: 4.0 at 4.6252", "Sell: 3.0 at 4.5795"]);
  });
});
