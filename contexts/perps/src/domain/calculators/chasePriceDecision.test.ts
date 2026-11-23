import BigNumber from "bignumber.js";
import { describe, expect, test } from "vitest";

import { PerpMarket, type PerpMarketFields } from "../entities/PerpMarket";
import { decideChasePrice, type ChasePriceDecisionInput } from "./chasePriceDecision";

function makeMarket(overrides: Partial<PerpMarketFields> = {}): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
    ...overrides,
  });
}

const market = makeMarket();
const bn = (value: string): BigNumber => new BigNumber(value);

interface DecisionCase {
  readonly name: string;
  readonly input: Omit<ChasePriceDecisionInput, "market">;
  readonly expected:
    { readonly kind: "noop" } | { readonly kind: "place" | "reprice"; readonly price: string };
}

const cases: ReadonlyArray<DecisionCase> = [
  {
    name: "首次买入朝卖一挪一跳",
    input: {
      side: "buy",
      bbo: { bid: bn("2000"), ask: bn("2001") },
      restingPrice: null,
      boundaryPrice: null,
    },
    expected: { kind: "place", price: "2000.1" },
  },
  {
    name: "首次卖出朝买一挪一跳",
    input: {
      side: "sell",
      bbo: { bid: bn("1999"), ask: bn("2001") },
      restingPrice: null,
      boundaryPrice: null,
    },
    expected: { kind: "place", price: "2000.9" },
  },
  {
    name: "买单挂单价已不差于买一",
    input: {
      side: "buy",
      bbo: { bid: bn("2000"), ask: bn("2001") },
      restingPrice: bn("2000"),
      boundaryPrice: null,
    },
    expected: { kind: "noop" },
  },
  {
    name: "卖单挂单价已不差于卖一",
    input: {
      side: "sell",
      bbo: { bid: bn("1999"), ask: bn("2001") },
      restingPrice: bn("2001"),
      boundaryPrice: null,
    },
    expected: { kind: "noop" },
  },
  {
    name: "买入价差恰好一跳时停在买一",
    input: {
      side: "buy",
      bbo: { bid: bn("2000"), ask: bn("2000.1") },
      restingPrice: null,
      boundaryPrice: null,
    },
    expected: { kind: "place", price: "2000" },
  },
  {
    name: "卖出价差恰好一跳时停在卖一",
    input: {
      side: "sell",
      bbo: { bid: bn("2000"), ask: bn("2000.1") },
      restingPrice: null,
      boundaryPrice: null,
    },
    expected: { kind: "place", price: "2000.1" },
  },
  {
    name: "买入候选价被上限取 min",
    input: {
      side: "buy",
      bbo: { bid: bn("1999"), ask: bn("2001") },
      restingPrice: null,
      boundaryPrice: bn("1999"),
    },
    expected: { kind: "place", price: "1999" },
  },
  {
    name: "卖出候选价被上限取 max",
    input: {
      side: "sell",
      bbo: { bid: bn("1999"), ask: bn("2001") },
      restingPrice: null,
      boundaryPrice: bn("2001"),
    },
    expected: { kind: "place", price: "2001" },
  },
  {
    name: "买入候选价夹取到上限后等于现有挂单价时不重复改价",
    input: {
      side: "buy",
      bbo: { bid: bn("2000.2"), ask: bn("2001") },
      restingPrice: bn("2000.1"),
      boundaryPrice: bn("2000.1"),
    },
    expected: { kind: "noop" },
  },
  {
    name: "已有买单随盘口前进时改价",
    input: {
      side: "buy",
      bbo: { bid: bn("2000.2"), ask: bn("2001") },
      restingPrice: bn("2000.1"),
      boundaryPrice: null,
    },
    expected: { kind: "reprice", price: "2000.3" },
  },
];

describe("decideChasePrice", () => {
  test.each(cases)("$name", ({ input, expected }) => {
    const decision = decideChasePrice({ market, ...input });
    expect(decision.kind).toBe(expected.kind);
    if (decision.kind !== "noop" && expected.kind !== "noop") {
      expect(decision.price.toFixed()).toBe(expected.price);
    }
  });

  test("低价高精度按 BigNumber 一跳，不退化成浮点", () => {
    const decision = decideChasePrice({
      market: makeMarket({ szDecimals: 0 }),
      side: "buy",
      bbo: { bid: bn("0.12345"), ask: bn("0.12399") },
      restingPrice: null,
      boundaryPrice: null,
    });

    expect(decision.kind).toBe("place");
    if (decision.kind === "place") expect(decision.price.toFixed()).toBe("0.12346");
  });

  test.each([
    { side: "sell" as const, bid: "0.9", ask: "1", expected: "0.99999" },
    { side: "sell" as const, bid: "9990", ask: "10000", expected: "9999.9" },
    { side: "buy" as const, bid: "0.99999", ask: "1.1", expected: "1" },
    { side: "buy" as const, bid: "9999.9", ask: "10001", expected: "10000" },
  ])("跨价格数量级的一跳仍取相邻合法价：$side $bid/$ask", ({ side, bid, ask, expected }) => {
    const decision = decideChasePrice({
      market: makeMarket({ szDecimals: 0 }),
      side,
      bbo: { bid: bn(bid), ask: bn(ask) },
      restingPrice: null,
      boundaryPrice: null,
    });

    expect(decision.kind).toBe("place");
    if (decision.kind === "place") expect(decision.price.toFixed()).toBe(expected);
  });

  test.each([
    { field: "bid", bbo: { bid: bn("NaN"), ask: bn("2") }, restingPrice: null },
    {
      field: "boundary",
      bbo: { bid: bn("1"), ask: bn("2") },
      restingPrice: null,
      boundaryPrice: bn("NaN"),
    },
  ])("拒绝非有限金融值：$field", ({ bbo, restingPrice, boundaryPrice = null }) => {
    expect(() =>
      decideChasePrice({
        market,
        side: "buy",
        bbo,
        restingPrice,
        boundaryPrice,
      }),
    ).toThrow(RangeError);
  });
});
