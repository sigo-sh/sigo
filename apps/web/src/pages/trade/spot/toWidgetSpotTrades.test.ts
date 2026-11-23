import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import type { SpotRecentTradesResult } from "@sigla/spot";
import { projectSpotRecentTrades } from "@sigla/spot/testing";

import { toWidgetSpotTrades } from "./toWidgetSpotTrades";

const BUYER = "0x1111111111111111111111111111111111111111" satisfies Address;
const SELLER = "0x2222222222222222222222222222222222222222" satisfies Address;

describe("toWidgetSpotTrades", () => {
  it("保留原始 px/sz，只附加投影出的合法买卖方", () => {
    const trades: SpotRecentTradesResult["trades"] = [
      {
        px: "36.10",
        sz: "0.50",
        side: "sell",
        hash: "0xabc",
        time: 9,
        tid: 3,
        users: [BUYER, "not-an-address"],
      },
      {
        px: "1",
        sz: "2",
        side: "buy",
        hash: "0xdef",
        time: 10,
        tid: 4,
        users: [BUYER, SELLER],
      },
    ];
    expect(toWidgetSpotTrades({ trades, rows: projectSpotRecentTrades("@107", trades) })).toEqual([
      {
        px: "36.10",
        sz: "0.50",
        side: "sell",
        hash: "0xabc",
        time: 9,
        tid: 3,
        buyer: BUYER,
      },
      {
        px: "1",
        sz: "2",
        side: "buy",
        hash: "0xdef",
        time: 10,
        tid: 4,
        buyer: BUYER,
        seller: SELLER,
      },
    ]);
  });
});
