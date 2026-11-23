import { describe, expect, it } from "vitest";

import { resolveCashtagTradeTarget } from "./cashtag";

const MARKETS = {
  perpCoins: ["BTC", "kPEPE", "xyz:NVDA"],
  spotLocators: ["PURR/USDC", "HYPE/USDC"],
};

describe("resolveCashtagTradeTarget —— 币种标签 → 交易定位串（SIG-251）", () => {
  it.each([
    ["perp 裸 coin", "BTC", { kind: "perp", locator: "BTC" }],
    ["大小写敏感的 perp", "kPEPE", { kind: "perp", locator: "kPEPE" }],
    ["spot 两个显示名段", "PURR/USDC", { kind: "spot", locator: "PURR/USDC" }],
  ] as const)("%s", (_name, symbol, expected) => {
    expect(resolveCashtagTradeTarget(symbol, MARKETS)).toEqual(expected);
  });

  it("不存在的币 / 本网络没有 → null（界面保持普通文字不可点）", () => {
    expect(resolveCashtagTradeTarget("FAKE", MARKETS)).toBeNull();
    expect(resolveCashtagTradeTarget("BTC/USDC", MARKETS)).toBeNull();
  });

  it("outcome 形不参与币种标签", () => {
    expect(resolveCashtagTradeTarget("btc-up", MARKETS)).toBeNull();
  });

  it("perps / spot 清单未到时也是 null（元数据缺失不可点）", () => {
    expect(resolveCashtagTradeTarget("BTC", { perpCoins: [], spotLocators: [] })).toBeNull();
  });
});
