/**
 * PredictionEventTrade ACL —— 普通 event 的同 transaction 多行反例 + fail-closed。
 *
 * 夹具取自 2026-08-07 protocol spike 的 ordinary event：同一撮合 transaction 同时产生 Yes / No
 * 两条参与者记录。默认 taker-only 只会留一条；拿 transactionHash 当 row id 也只会留一条。
 */
import { describe, expect, it } from "vitest";

import type { DataApiEventTradeDto } from "./dataApiDto";
import { mapEventTrade, mapEventTrades } from "./mapEventTrade";

const TRANSACTION_HASH = "0xd0c4e79c748791500e73180d5ffb7d1dea25639b11aa2f9dbda70f730cd0163d";

function ordinaryRow(overrides: Partial<DataApiEventTradeDto> = {}): DataApiEventTradeDto {
  return {
    proxyWallet: "0x1111111111111111111111111111111111111111",
    side: "BUY",
    asset: "yes-token",
    size: 100.07,
    price: 0.123,
    timestamp: 1_786_100_704,
    title: "US announces end of Iranian blockade by August 7, 2026?",
    outcome: "Yes",
    name: "maker-one",
    pseudonym: "Calm-Market",
    profileImage: "https://images.example/maker-one.png",
    transactionHash: TRANSACTION_HASH,
    ...overrides,
  };
}

describe("mapEventTrades — all-participant 行保真", () => {
  it("🔴 普通 event 同 transaction 的互补 outcome 两行都保留，transactionHash 只是 group identity", () => {
    const trades = mapEventTrades([
      ordinaryRow(),
      ordinaryRow({
        proxyWallet: "0x2222222222222222222222222222222222222222",
        asset: "no-token",
        price: 0.877,
        outcome: "No",
        name: "maker-two",
      }),
    ]);

    expect(trades).toHaveLength(2);
    expect(trades.map((trade) => trade.transactionHash)).toEqual([
      TRANSACTION_HASH,
      TRANSACTION_HASH,
    ]);
    expect(trades.map((trade) => trade.assetId)).toEqual(["yes-token", "no-token"]);
    expect(trades.map((trade) => trade.outcome)).toEqual(["Yes", "No"]);
  });

  it("金融值从 ACL 起就是 BigNumber，USD 金额由 entity 派生", () => {
    const trade = mapEventTrade(ordinaryRow());

    expect(trade).toMatchObject({
      proxyWallet: "0x1111111111111111111111111111111111111111",
      displayName: { kind: "handle", value: "maker-one" },
      avatarUrl: "https://images.example/maker-one.png",
      side: "BUY",
      action: "bought",
      assetId: "yes-token",
      marketTitle: "US announces end of Iranian blockade by August 7, 2026?",
      outcome: "Yes",
      transactionHash: TRANSACTION_HASH,
    });
    expect(trade?.price.toFixed()).toBe("0.123");
    expect(trade?.size.toFixed()).toBe("100.07");
    expect(trade?.timestamp.toFixed()).toBe("1786100704");
    expect(trade?.usdAmount.toFixed()).toBe("12.30861");
  });

  it.each([
    ["未知 side", { side: "MINT" }],
    ["非法 price", { price: "not-a-price" }],
    ["越界 price", { price: "1.01" }],
    ["非正 size", { size: 0 }],
    ["非法 timestamp", { timestamp: "yesterday" }],
    ["缺 asset", { asset: "" }],
    ["缺 transactionHash", { transactionHash: "" }],
  ])("%s → fail closed 丢整行", (_label, overrides) => {
    expect(mapEventTrade(ordinaryRow(overrides))).toBeNull();
  });
});
