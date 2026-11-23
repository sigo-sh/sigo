// Portfolio Margin Repay 内核（SIGLA-1003）——经 `@sigla/spot` 包根测输入 → 输出。
// 夹具形状取自 2026-10-06 testnet PM 账户实测（docs/spikes/earn-borrow-lend/FINDINGS.md「Portfolio Margin 卖币还款」）。
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { BUILDER_FEE_RATE } from "@sigla/shared-kernel";

import { SpotBalance } from "../entities/SpotBalance";
import { SpotMarket } from "../entities/SpotMarket";
import {
  calculatePortfolioMarginSellAvailable,
  quotePortfolioMarginRepay,
  type QuotePortfolioMarginRepayInput,
} from "./portfolioMarginRepay";

function market(fields: {
  readonly name: string;
  readonly tokenIdx: number;
  readonly quoteTokenIdx: number;
  readonly assetIndex: number;
  readonly szDecimals?: number;
  readonly quote?: string;
}): SpotMarket {
  return new SpotMarket({
    name: fields.name,
    tokenIdx: fields.tokenIdx,
    quoteTokenIdx: fields.quoteTokenIdx,
    assetIndex: fields.assetIndex,
    wsCoin: `@${fields.assetIndex}`,
    szDecimals: fields.szDecimals ?? 2,
    quote: fields.quote ?? "USDC",
    tokenId: "0x00",
    isCanonical: false,
    isStrict: false,
  });
}

const TZERO = 1204;
const HYPE = 1105;
const ACDD = 1219;

const MARKETS = {
  tzeroUsdc: market({ name: "TZERO", tokenIdx: TZERO, quoteTokenIdx: 0, assetIndex: 1115 }),
  hypeUsdc: market({ name: "HYPE", tokenIdx: HYPE, quoteTokenIdx: 0, assetIndex: 1035 }),
  hypeTzero: market({
    name: "HYPE",
    tokenIdx: HYPE,
    quoteTokenIdx: TZERO,
    assetIndex: 1207,
    quote: "TZERO",
  }),
  acddTzero: market({
    name: "ACDD",
    tokenIdx: ACDD,
    quoteTokenIdx: TZERO,
    assetIndex: 1283,
    szDecimals: 1,
    quote: "TZERO",
  }),
} as const;

const BALANCES = [
  new SpotBalance({
    coin: "USDC",
    token: 0,
    total: "10537.77360814",
    hold: "-112.17013399",
    entryNtl: "0",
    supplied: "10537.77360814",
  }),
  new SpotBalance({ coin: "PURR", token: 1, total: "20.9852", hold: "0", entryNtl: "0" }),
  new SpotBalance({
    coin: "HYPE",
    token: HYPE,
    total: "1.666756",
    hold: "0",
    entryNtl: "0",
    supplied: "1.666756",
  }),
  new SpotBalance({
    coin: "TZERO",
    token: TZERO,
    total: "-15.00000039",
    hold: "-155.21266788",
    spotHold: "-15.00000039",
    entryNtl: "-15.00000039",
    borrowed: "15.0000004",
  }),
  new SpotBalance({ coin: "ACDD", token: ACDD, total: "4.9965", hold: "0", entryNtl: "12" }),
];

const ORACLE = new Map([
  [0, new BigNumber(1)],
  [HYPE, new BigNumber(40)],
  [TZERO, new BigNumber("0.8")],
]);
const MARK = new Map([
  [0, new BigNumber(1)],
  [HYPE, new BigNumber(40)],
  [TZERO, new BigNumber("0.8")],
  [ACDD, new BigNumber("2.4")],
]);

function input(overrides: Partial<QuotePortfolioMarginRepayInput> = {}) {
  return {
    markets: Object.values(MARKETS),
    balances: BALANCES,
    oraclePxFor: (token: number) => ORACLE.get(token),
    usdcMarkFor: (token: number) => MARK.get(token),
    debtToken: undefined,
    sellToken: undefined,
    amount: { kind: "percent", percent: 100 },
    mid: "0.8",
    takerFeeRate: "0.0007",
    maxSlippageBps: 800,
    ...overrides,
  } satisfies QuotePortfolioMarginRepayInput;
}

describe("quotePortfolioMarginRepay", () => {
  it("债务只取带 borrowed 的余额行；无债务即 noDebt", () => {
    expect(quotePortfolioMarginRepay(input()).debts).toEqual([
      { token: TZERO, label: "TZERO", borrowed: new BigNumber("15.0000004") },
    ]);
    const noDebt = quotePortfolioMarginRepay(
      input({ balances: BALANCES.filter((balance) => balance.token !== TZERO) }),
    );
    expect(noDebt.blocker).toBe("noDebt");
    expect(noDebt.debt).toBeUndefined();
  });

  it("Asset to Sell = 与债务有直接盘的正余额，按 USD 值降序（PURR 无盘被排除）", () => {
    const quote = quotePortfolioMarginRepay(input());
    expect(quote.sellOptions.map((option) => [option.label, option.route.side])).toEqual([
      ["USDC", "buy"],
      ["HYPE", "sell"],
      ["ACDD", "sell"],
    ]);
    expect(quote.sell?.label).toBe("USDC");
    expect(quote.sellOptions[0]?.route.isStablePair).toBe(true);
    expect(quote.sellOptions[1]?.route.isStablePair).toBe(false);
  });

  it("100% 买债务（USDC→TZERO）：数量 ×(1 + taker×0.2 + 滑点) 向上取整，quote = size × mid", () => {
    const quote = quotePortfolioMarginRepay(input());
    // 15.0000004 × (1 + 0.0007×0.2 + 0.08) = 16.2021004…，ceil 2 位 = 16.21；× 0.8 = 12.968 USDC。
    expect(quote.order).toEqual({ market: MARKETS.tzeroUsdc, side: "buy", size: "16.21" });
    expect(quote.estimatedAmountToSell?.toFixed()).toBe("12.968");
    expect(quote.amountToSellDecimals).toBe(2);
    expect(quote.estimatedFee?.toFixed()).toBe(
      new BigNumber("15.0000004").times("0.00014").toFixed(),
    );
    expect(quote.percent).toBe(100);
  });

  it("100% 卖 HYPE：size = ceil(amount × (1 + taker + builder + 滑点) / mid)，费率计入卖侧 builder", () => {
    const quote = quotePortfolioMarginRepay(input({ sellToken: HYPE, mid: "40" }));
    const buffer = new BigNumber(1).plus("0.0007").plus(BUILDER_FEE_RATE).plus("0.08");
    const size = new BigNumber("15.0000004")
      .times(buffer)
      .div(40)
      .decimalPlaces(2, BigNumber.ROUND_CEIL);
    expect(quote.order).toEqual({ market: MARKETS.hypeTzero, side: "sell", size: size.toFixed() });
    expect(quote.estimatedAmountToSell?.toFixed()).toBe(size.toFixed());
    expect(quote.availableBalance?.toFixed()).toBe("1.66");
  });

  it("非 100%：乘数 1 向下截断；卖出侧 quote < 10 即 belowMinimum", () => {
    const quote = quotePortfolioMarginRepay(
      input({ sellToken: HYPE, mid: "40", amount: { kind: "percent", percent: 50 } }),
    );
    expect(quote.repayAmount.toFixed()).toBe("7.5000002");
    expect(quote.estimatedAmountToSell?.toFixed()).toBe("0.18");
    expect(quote.blocker).toBe("belowMinimum");
  });

  it("手输数量回推百分比，且不触发 100% 缓冲", () => {
    const quote = quotePortfolioMarginRepay(
      input({ amount: { kind: "exact", input: "15.0000004" } }),
    );
    expect(quote.percent).toBe(100);
    expect(quote.order?.size).toBe("15");
  });

  it("卖出量超过可用额 ⇒ insufficientBalance；非法输入 ⇒ amountInvalid；缺 mid ⇒ priceUnavailable", () => {
    expect(quotePortfolioMarginRepay(input({ sellToken: ACDD, mid: "3" })).blocker).toBe(
      "insufficientBalance",
    );
    expect(
      quotePortfolioMarginRepay(input({ amount: { kind: "exact", input: "abc" } })).blocker,
    ).toBe("amountInvalid");
    expect(quotePortfolioMarginRepay(input({ mid: null })).blocker).toBe("priceUnavailable");
    expect(
      quotePortfolioMarginRepay(input({ amount: { kind: "percent", percent: 0 } })).blocker,
    ).toBe("amountRequired");
  });

  it("费率未到时 Estimated Fee 缺席、缓冲只含滑点", () => {
    const quote = quotePortfolioMarginRepay(input({ takerFeeRate: undefined }));
    expect(quote.estimatedFee).toBeUndefined();
    // 15.0000004 × 1.08 = 16.20000043，ceil 2 位 = 16.21。
    expect(quote.order?.size).toBe("16.21");
  });
});

describe("calculatePortfolioMarginSellAvailable（官方 Q8）", () => {
  const hype = (hold: string) =>
    new SpotBalance({
      coin: "HYPE",
      token: HYPE,
      total: "1.666756",
      hold,
      entryNtl: "0",
      supplied: "1.666756",
    });

  it("PM 下可用额放大到 min(债务 × debtPx / sellPx × 1.02, supplied)", () => {
    // 15 × 0.8 / 40 × 1.02 = 0.306 > available 0.166756 ⇒ 0.306。
    expect(
      calculatePortfolioMarginSellAvailable({
        sell: hype("1.5"),
        debtBorrowed: new BigNumber(15),
        sellOraclePx: new BigNumber(40),
        debtOraclePx: new BigNumber("0.8"),
      }).toFixed(),
    ).toBe("0.306");
  });

  it("缺 supplied / borrowed / oracle 时回落 total − hold", () => {
    expect(
      calculatePortfolioMarginSellAvailable({
        sell: hype("1.5"),
        debtBorrowed: null,
        sellOraclePx: new BigNumber(40),
        debtOraclePx: new BigNumber("0.8"),
      }).toFixed(),
    ).toBe("0.166756");
    expect(
      calculatePortfolioMarginSellAvailable({
        sell: hype("1.5"),
        debtBorrowed: new BigNumber(15),
        sellOraclePx: undefined,
        debtOraclePx: new BigNumber("0.8"),
      }).toFixed(),
    ).toBe("0.166756");
  });
});
