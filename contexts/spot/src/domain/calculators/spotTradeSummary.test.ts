import { describe, expect, it } from "vitest";

import { summarizeSpotTradesByCoin } from "./spotTradeSummary";

const fill = (
  coin: string,
  side: "buy" | "sell",
  price: string,
  size: string,
  fee: string,
  feeToken: string,
) => ({
  coin,
  side,
  price,
  size,
  fee,
  feeToken,
});

describe("summarizeSpotTradesByCoin", () => {
  it("按 pair 聚合：买卖笔数 / base 量 / quote 名义额；手续费按 feeToken 分币种累加（不折算）", () => {
    const rows = summarizeSpotTradesByCoin([
      fill("@107", "buy", "40.0", "1.5", "0.0105", "HYPE"),
      fill("@107", "sell", "41.2", "0.5", "0.0144", "USDC"),
      fill("@107", "buy", "40.1", "0.1", "-0.0001", "HYPE"),
      fill("PURR/USDC", "buy", "4.5795", "3.0", "0.0021", "PURR"),
    ]);
    expect(
      rows.map((row) => ({
        coin: row.coin,
        fills: row.fillCount,
        buys: row.buyCount,
        sells: row.sellCount,
        bought: row.boughtSize.toFixed(),
        sold: row.soldSize.toFixed(),
        boughtNotional: row.boughtNotional.toFixed(),
        soldNotional: row.soldNotional.toFixed(),
        volume: row.volume.toFixed(),
        fees: row.fees.map((fee) => [fee.token, fee.amount.toFixed()]),
      })),
    ).toEqual([
      {
        coin: "@107",
        fills: 3,
        buys: 2,
        sells: 1,
        bought: "1.6",
        sold: "0.5",
        // 40 × 1.5 + 40.1 × 0.1
        boughtNotional: "64.01",
        soldNotional: "20.6",
        volume: "84.61",
        fees: [
          ["HYPE", "0.0104"],
          ["USDC", "0.0144"],
        ],
      },
      {
        coin: "PURR/USDC",
        fills: 1,
        buys: 1,
        sells: 0,
        bought: "3",
        sold: "0",
        boughtNotional: "13.7385",
        soldNotional: "0",
        volume: "13.7385",
        fees: [["PURR", "0.0021"]],
      },
    ]);
  });

  it("无成交 → 空；同额按 coin 排序", () => {
    expect(summarizeSpotTradesByCoin([])).toEqual([]);
    const rows = summarizeSpotTradesByCoin([
      fill("@2", "buy", "1", "1", "0", "USDC"),
      fill("@1", "buy", "1", "1", "0", "USDC"),
    ]);
    expect(rows.map((row) => row.coin)).toEqual(["@1", "@2"]);
  });
});
