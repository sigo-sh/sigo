import { describe, expect, it } from "vitest";

import { SpotBalance } from "../../domain/entities/SpotBalance";
import { SpotMarket } from "../../domain/entities/SpotMarket";
import { buildSpotShareSnapshot } from "./spotShareSnapshot";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1105,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

function balance(
  fields: {
    readonly coin?: string;
    readonly token?: number;
    readonly total?: string;
    readonly entryNtl?: string;
  } = {},
): SpotBalance {
  return new SpotBalance({
    coin: fields.coin ?? "HYPE",
    token: fields.token ?? 1105,
    total: fields.total ?? "2.767416",
    hold: "0",
    entryNtl: fields.entryNtl ?? "188.74221216",
  });
}

describe("buildSpotShareSnapshot", () => {
  it("把 HYPE 余额坍缩为带 spot identity 的亏损分享快照", () => {
    expect(buildSpotShareSnapshot({ balance: balance(), market, markPrice: "26.7" })).toEqual({
      kind: "spot",
      coin: "HYPE",
      tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
      displayName: "HYPE/USDC",
      badgeText: "SPOT",
      roeText: "-60.9%",
      tone: "loss",
      entryPriceText: "68.202",
      markPriceText: "26.700",
    });
  });

  it("盈利与零 ROE 使用带正号文案和 profit tone", () => {
    expect(
      buildSpotShareSnapshot({
        balance: balance({ total: "2", entryNtl: "20" }),
        market,
        markPrice: "12.345",
      }),
    ).toMatchObject({ roeText: "+23.5%", tone: "profit" });
    expect(
      buildSpotShareSnapshot({
        balance: balance({ total: "2", entryNtl: "20" }),
        market,
        markPrice: "10",
      }),
    ).toMatchObject({ roeText: "+0.0%", tone: "profit" });
  });

  it.each([
    ["USDC", balance({ coin: "USDC", token: 0 }), market, "1"],
    ["无成本基准", balance({ entryNtl: "0" }), market, "26.7"],
    ["无余额", balance({ total: "0" }), market, "26.7"],
    ["mark 缺失", balance(), market, null],
    ["mark 非数字", balance(), market, "not-a-price"],
    ["mark 非正数", balance(), market, "0"],
    ["token identity 不匹配", balance({ token: 42 }), market, "26.7"],
  ])("%s 时不可分享", (_caseName, targetBalance, targetMarket, markPrice) => {
    expect(
      buildSpotShareSnapshot({ balance: targetBalance, market: targetMarket, markPrice }),
    ).toBeNull();
  });
});
