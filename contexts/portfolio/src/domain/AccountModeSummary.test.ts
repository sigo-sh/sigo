import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { PerpsDexAccountRisk } from "@sigla/perps";
import type { SpotUsdcValuation } from "@sigla/spot";
import { SpotUsdcMarketIndex } from "@sigla/spot/testing";

import {
  buildAccountModeSummary,
  buildTradePortfolioValue,
  marginRatioFromAccountModeSummary,
  type TradePortfolioValueInput,
} from "./AccountModeSummary";

/**
 * 把「base/quote/markPx」的市场夹具折成 spot 的估值器（wsCoin 按下标造，夹具不关心它的值）。
 * `markPx: null` 表示该市场当帧缺价。
 */
function valuationFor(
  markets: ReadonlyArray<{
    readonly baseToken: number;
    readonly quoteToken: number;
    readonly markPx: string | null;
  }>,
): SpotUsdcValuation {
  const marks = new Map<string, string>();
  const index = new SpotUsdcMarketIndex(
    markets.map((market, i) => {
      if (market.markPx !== null) marks.set(`@${i}`, market.markPx);
      return {
        name: `T${market.baseToken}`,
        tokenIdx: market.baseToken,
        quoteTokenIdx: market.quoteToken,
        wsCoin: `@${i}`,
      };
    }),
  );
  return index.valuationWith((wsCoin) => {
    const markPx = marks.get(wsCoin);
    return markPx === undefined ? undefined : new BigNumber(markPx);
  });
}

const PERPS_RISK: ReadonlyArray<PerpsDexAccountRisk> = [
  {
    dex: "",
    collateralToken: 0,
    marginSummary: {
      accountValue: new BigNumber("100.25"),
      totalNotionalPosition: new BigNumber("80.5"),
    },
    crossMarginSummary: {
      accountValue: new BigNumber("90"),
      totalNotionalPosition: new BigNumber("70"),
    },
    crossMaintenanceMargin: new BigNumber("4.5"),
    withdrawable: new BigNumber("200"),
    isolatedMargin: new BigNumber("10.5"),
    positions: [
      {
        coin: "BTC",
        marginMode: "cross",
        marginUsed: new BigNumber("8"),
        unrealizedPnl: new BigNumber("1.25"),
      },
      {
        coin: "ETH",
        marginMode: "isolated",
        marginUsed: new BigNumber("10.5"),
        unrealizedPnl: new BigNumber("-0.25"),
      },
    ],
  },
  {
    dex: "xyz",
    collateralToken: 5,
    marginSummary: {
      accountValue: new BigNumber("50"),
      totalNotionalPosition: new BigNumber("40"),
    },
    crossMarginSummary: {
      accountValue: new BigNumber("45"),
      totalNotionalPosition: new BigNumber("35"),
    },
    crossMaintenanceMargin: new BigNumber("2"),
    withdrawable: new BigNumber("30"),
    isolatedMargin: new BigNumber("5"),
    positions: [
      {
        coin: "xyz:NVDA",
        marginMode: "isolated",
        marginUsed: new BigNumber("5"),
        unrealizedPnl: new BigNumber("3"),
      },
    ],
  },
];

const COLLATERAL_VALUATION = valuationFor([{ baseToken: 5, quoteToken: 0, markPx: "0.999" }]);

describe("buildTradePortfolioValue", () => {
  it("汇总 USDC、直报价 token 与多 token，且保持十进制金融精度", () => {
    const value = buildTradePortfolioValue({
      balances: [
        { token: 0, total: new BigNumber("10.01") },
        { token: 150, total: new BigNumber("0.1") },
        { token: 1, total: new BigNumber("3") },
        { token: 999, total: new BigNumber("999") },
      ],
      valuation: valuationFor([
        { baseToken: 150, quoteToken: 0, markPx: "2311" },
        { baseToken: 1, quoteToken: 0, markPx: "0.14" },
      ]),
      outcomeMarks: [],
    });

    expect(value.toFixed()).toBe("241.53");
    expect(value.toFixed()).not.toBe("241.53000000000002");
  });

  it("经 quote token 的 USDC mark 转换非 USDC 报价余额", () => {
    const value = buildTradePortfolioValue({
      balances: [{ token: 20, total: new BigNumber("0.25") }],
      valuation: valuationFor([
        { baseToken: 20, quoteToken: 5, markPx: "100000" },
        { baseToken: 5, quoteToken: 0, markPx: "0.999" },
      ]),
      outcomeMarks: [],
    });

    expect(value.toFixed()).toBe("24975");
  });

  it("同一 token 同时有直报价与 quote 路径时优先使用直接 USDC mark", () => {
    const value = buildTradePortfolioValue({
      balances: [{ token: 20, total: new BigNumber("1") }],
      valuation: valuationFor([
        { baseToken: 20, quoteToken: 5, markPx: "100000" },
        { baseToken: 5, quoteToken: 0, markPx: "0.999" },
        { baseToken: 20, quoteToken: 0, markPx: "100100" },
      ]),
      outcomeMarks: [],
    });

    expect(value.toFixed()).toBe("100100");
  });

  it("按官方 outcome mark 估值支持的 outcome balance，并排除 fallback outcome", () => {
    const value = buildTradePortfolioValue({
      balances: [
        { token: 102180, total: new BigNumber("10") },
        { token: 102170, total: new BigNumber("999") },
      ],
      valuation: valuationFor([]),
      outcomeMarks: [
        {
          token: 102180,
          quoteToken: 0,
          markPx: new BigNumber("0.42"),
        },
      ],
    });

    expect(value.toFixed()).toBe("4.2");
  });

  it("缺失 mark 的余额不伪造价格，也不阻断其余受支持余额", () => {
    const value = buildTradePortfolioValue({
      balances: [
        { token: 0, total: new BigNumber("8") },
        { token: 99, total: new BigNumber("100") },
      ],
      valuation: valuationFor([{ baseToken: 99, quoteToken: 0, markPx: null }]),
      outcomeMarks: [],
    });

    expect(value.toFixed()).toBe("8");
  });

  it("Trade Portfolio Value 不读取 Vault equity", () => {
    const inputWithVaults: TradePortfolioValueInput & {
      readonly vaultEquities: ReadonlyArray<{ readonly equityUsd: string }>;
    } = {
      balances: [{ token: 0, total: new BigNumber("12") }],
      valuation: valuationFor([]),
      outcomeMarks: [],
      vaultEquities: [{ equityUsd: "1000" }],
    };

    expect(buildTradePortfolioValue(inputWithVaults).toFixed()).toBe("12");
  });
});

describe("buildAccountModeSummary", () => {
  it.each([
    ["unifiedAccount", "unified"],
    ["portfolioMargin", "portfolioMargin"],
    ["disabled", "manual"],
    ["default", "manual"],
    ["dexAbstraction", "manual"],
  ] as const)("把 HL %s 映射为 %s 变体", (accountMode, expectedKind) => {
    expect(buildAccountModeSummary(accountMode, undefined).kind).toBe(expectedKind);
  });

  it("Manual 用全 DEX、按 collateral USDC mark 聚合完整 Account Equity 与 Perps Overview", () => {
    const summary = buildAccountModeSummary("disabled", new BigNumber("25"), {
      dexes: PERPS_RISK,
      valuation: COLLATERAL_VALUATION,
    });

    expect(summary).toMatchObject({ kind: "manual" });
    if (summary.kind !== "manual") throw new Error("expected manual summary");
    expect(summary.spotEquityUsdc?.toFixed()).toBe("25");
    expect(summary.perpsEquityUsdc?.toFixed()).toBe("150.2");
    expect(summary.perpsBalanceUsdc?.toFixed()).toBe("146.203");
    expect(summary.unrealizedPnlUsdc?.toFixed()).toBe("3.997");
    expect(summary.crossMarginRatio?.toFixed(12)).toBe("0.048149383128");
    expect(summary.maintenanceMarginUsdc?.toFixed()).toBe("6.498");
    expect(summary.crossAccountLeverage?.toFixed(12)).toBe("0.777777777778");
    expect(summary.perpsEquityUsdc?.toFixed()).not.toBe("100.25");
    expect(summary.perpsEquityUsdc?.toFixed()).not.toBe("150.25");
  });

  it("Manual 只有主 DEX 一份切片时 cross margin ratio = 维持保证金 ÷ cross 净值（`/server` 门对账夹具）", () => {
    const summary = buildAccountModeSummary("disabled", new BigNumber("25"), {
      dexes: [PERPS_RISK[0]!],
      valuation: COLLATERAL_VALUATION,
    });

    if (summary.kind !== "manual") throw new Error("expected manual summary");
    expect(summary.crossMarginRatio?.toFixed()).toBe("0.05");
    expect(summary.spotEquityUsdc?.toFixed()).toBe("25");
  });

  it("账户卡口径保证金率按模式取 cross / portfolio margin / unified 比率", () => {
    const manual = buildAccountModeSummary("disabled", undefined, {
      dexes: [PERPS_RISK[0]!],
      valuation: COLLATERAL_VALUATION,
    });
    const portfolioMargin = buildAccountModeSummary("portfolioMargin", undefined, undefined, {
      portfolioMarginRatio: new BigNumber("0.42"),
      usdcToken: 0,
      portfolioBorrowRatios: new Map(),
    });

    expect(marginRatioFromAccountModeSummary(manual)?.toFixed()).toBe("0.05");
    expect(marginRatioFromAccountModeSummary(portfolioMargin)?.toFixed()).toBe("0.42");
    expect(
      marginRatioFromAccountModeSummary(buildAccountModeSummary("unifiedAccount", undefined)),
    ).toBeUndefined();
  });

  it.each([
    ["0.8", "normal"],
    ["0.8001", "high"],
  ] as const)("Manual cross margin ratio %s 的风险级别为 %s", (maintenance, riskLevel) => {
    const summary = buildAccountModeSummary("disabled", undefined, {
      dexes: [
        {
          ...PERPS_RISK[0]!,
          crossMarginSummary: {
            accountValue: new BigNumber(1),
            totalNotionalPosition: new BigNumber(0),
          },
          crossMaintenanceMargin: new BigNumber(maintenance),
        },
      ],
      valuation: valuationFor([]),
    });

    if (summary.kind !== "manual") throw new Error("expected manual summary");
    expect(summary.crossMarginRiskLevel).toBe(riskLevel);
  });

  it.each(["unifiedAccount", "portfolioMargin"] as const)(
    "%s 与 Manual 共用全 DEX Unrealized PNL 和 Maintenance Margin",
    (mode) => {
      const summary = buildAccountModeSummary(mode, new BigNumber("25"), {
        dexes: PERPS_RISK,
        valuation: COLLATERAL_VALUATION,
      });

      if (summary.kind === "manual") throw new Error("expected automated account summary");
      expect(summary.unrealizedPnlUsdc?.toFixed()).toBe("3.997");
      expect(summary.perpsMaintenanceMarginUsdc?.toFixed()).toBe("6.498");
    },
  );

  it("Portfolio Margin 直接消费服务端 ratio/USDC borrow ratio，并按 LTV-adjusted denominator 计算 leverage", () => {
    const summary = buildAccountModeSummary(
      "portfolioMargin",
      new BigNumber("250"),
      {
        dexes: PERPS_RISK,
        valuation: COLLATERAL_VALUATION,
        collateralBalances: [
          { token: 0, total: new BigNumber("20.5") },
          { token: 5, total: new BigNumber("10") },
          { token: 150, total: new BigNumber("2") },
          { token: 197, total: new BigNumber("100") },
        ],
      },
      {
        portfolioMarginRatio: new BigNumber("0.81234"),
        usdcToken: 0,
        portfolioBorrowRatios: new Map([
          [0, new BigNumber("1.2")],
          [150, new BigNumber("0.4")],
        ]),
        lendingSupplies: [
          { token: 5, oraclePx: new BigNumber("1"), ltv: new BigNumber("0.9") },
          { token: 150, oraclePx: new BigNumber("25"), ltv: new BigNumber("0.5") },
          { token: 197, oraclePx: new BigNumber("70000"), ltv: new BigNumber("0") },
        ],
      },
    );

    if (summary.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(summary.portfolioMarginRatio?.toFixed()).toBe("0.81234");
    expect(summary.portfolioMarginRiskLevel).toBe("high");
    expect(summary.borrowCapUsed?.toFixed()).toBe("1");
    expect(summary.portfolioAccountLeverage?.toFixed(12)).toBe("1.891602090126");
    expect(summary.portfolioAccountLeverage?.toFixed(12)).not.toBe("3.442604132502");
  });

  it("Portfolio Margin 缺失服务端字段时不降级到 Unified 或零值", () => {
    const summary = buildAccountModeSummary("portfolioMargin", new BigNumber("25"), {
      dexes: PERPS_RISK,
      valuation: COLLATERAL_VALUATION,
      collateralBalances: [{ token: 0, total: new BigNumber("10") }],
    });

    if (summary.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(summary.portfolioMarginRatio).toBeUndefined();
    expect(summary.portfolioMarginRiskLevel).toBeUndefined();
    expect(summary.borrowCapUsed).toBeUndefined();
    expect(summary.portfolioAccountLeverage).toBeUndefined();
  });

  it.each([
    ["0.8", "normal"],
    ["0.8001", "high"],
  ] as const)("Portfolio Margin ratio %s 的风险级别为 %s", (ratio, riskLevel) => {
    const summary = buildAccountModeSummary("portfolioMargin", undefined, undefined, {
      portfolioMarginRatio: new BigNumber(ratio),
      usdcToken: 0,
      portfolioBorrowRatios: new Map(),
      lendingSupplies: [],
    });

    if (summary.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(summary.portfolioMarginRiskLevel).toBe(riskLevel);
  });

  it("Portfolio Margin 空账户对 leverage 使用官方零分母保护", () => {
    const summary = buildAccountModeSummary(
      "portfolioMargin",
      new BigNumber(0),
      {
        dexes: [
          {
            ...PERPS_RISK[0]!,
            crossMarginSummary: {
              accountValue: new BigNumber(0),
              totalNotionalPosition: new BigNumber(0),
            },
          },
        ],
        valuation: valuationFor([]),
        collateralBalances: [{ token: 0, total: new BigNumber("0") }],
      },
      {
        portfolioMarginRatio: new BigNumber(0),
        usdcToken: 0,
        portfolioBorrowRatios: new Map([[0, new BigNumber(0)]]),
        lendingSupplies: [],
      },
    );

    if (summary.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(summary.portfolioAccountLeverage?.toFixed()).toBe("0");
    expect(summary.portfolioAccountLeverage?.isFinite()).toBe(true);
  });

  it("Unified 按 collateral token 扣除 isolated margin 后取最大 ratio，并用全 DEX collateral 计算 leverage", () => {
    const summary = buildAccountModeSummary("unifiedAccount", new BigNumber("250"), {
      dexes: PERPS_RISK,
      valuation: COLLATERAL_VALUATION,
      collateralBalances: [
        { token: 0, total: new BigNumber("20.5") },
        { token: 5, total: new BigNumber("10") },
      ],
    });

    if (summary.kind !== "unified") throw new Error("expected unified summary");
    expect(summary.unifiedAccountRatio?.toFixed()).toBe("0.45");
    expect(summary.unifiedAccountRiskLevel).toBe("normal");
    expect(summary.unifiedAccountLeverage?.toFixed(12)).toBe("3.442604132502");
    expect(summary.unifiedAccountLeverage?.toFixed(12)).not.toBe("3.414634146341");
  });

  it("Unified 同 token 的 DEX 汇总 maintenance 与 isolated margin，ratio cap 到 1", () => {
    const duplicateCollateralDexes: ReadonlyArray<PerpsDexAccountRisk> = [
      PERPS_RISK[0]!,
      { ...PERPS_RISK[1]!, collateralToken: 0 },
    ];
    const summary = buildAccountModeSummary("unifiedAccount", new BigNumber("1"), {
      dexes: duplicateCollateralDexes,
      valuation: valuationFor([]),
      collateralBalances: [{ token: 0, total: new BigNumber("16") }],
    });

    if (summary.kind !== "unified") throw new Error("expected unified summary");
    expect(summary.unifiedAccountRatio?.toFixed()).toBe("1");
    expect(summary.unifiedAccountRiskLevel).toBe("high");
  });

  it.each([
    ["zero", "10.5"],
    ["negative", "10"],
  ] as const)("Unified %s available collateral 不伪造成功 ratio", (_case, total) => {
    const summary = buildAccountModeSummary("unifiedAccount", new BigNumber("1"), {
      dexes: [
        {
          ...PERPS_RISK[0]!,
          crossMarginSummary: {
            accountValue: new BigNumber(0),
            totalNotionalPosition: new BigNumber(0),
          },
        },
      ],
      valuation: valuationFor([]),
      collateralBalances: [{ token: 0, total: new BigNumber(total) }],
    });

    if (summary.kind !== "unified") throw new Error("expected unified summary");
    expect(summary.unifiedAccountRatio).toBeUndefined();
    expect(summary.unifiedAccountRiskLevel).toBeUndefined();
    expect(summary.unifiedAccountLeverage?.isFinite()).not.toBe(false);
  });

  it.each([
    ["0.8", "normal"],
    ["0.8001", "high"],
  ] as const)("Unified ratio %s 的风险级别为 %s", (maintenance, riskLevel) => {
    const summary = buildAccountModeSummary("unifiedAccount", new BigNumber("1"), {
      dexes: [
        {
          ...PERPS_RISK[0]!,
          crossMaintenanceMargin: new BigNumber(maintenance),
          isolatedMargin: new BigNumber(0),
        },
      ],
      valuation: valuationFor([]),
      collateralBalances: [{ token: 0, total: new BigNumber("1") }],
    });

    if (summary.kind !== "unified") throw new Error("expected unified summary");
    expect(summary.unifiedAccountRiskLevel).toBe(riskLevel);
  });

  it("Unified 零 collateral balance 时 leverage 不产生 NaN、Infinity 或伪造零值", () => {
    const summary = buildAccountModeSummary("unifiedAccount", new BigNumber("0"), {
      dexes: PERPS_RISK,
      valuation: COLLATERAL_VALUATION,
      collateralBalances: [
        { token: 0, total: new BigNumber("0") },
        { token: 5, total: new BigNumber("0") },
      ],
    });

    if (summary.kind !== "unified") throw new Error("expected unified summary");
    expect(summary.unifiedAccountLeverage).toBeUndefined();
  });

  it("Unified leverage 最终不显示负值", () => {
    const summary = buildAccountModeSummary("unifiedAccount", new BigNumber("0"), {
      dexes: [
        {
          ...PERPS_RISK[0]!,
          crossMarginSummary: {
            accountValue: new BigNumber("1"),
            totalNotionalPosition: new BigNumber("-5"),
          },
        },
      ],
      valuation: valuationFor([]),
      collateralBalances: [{ token: 0, total: new BigNumber("10") }],
    });

    if (summary.kind !== "unified") throw new Error("expected unified summary");
    expect(summary.unifiedAccountLeverage?.toFixed()).toBe("0");
  });

  it("单个 collateral mark 缺失时只让 Perps 依赖行不可用，Spot 仍保留", () => {
    const summary = buildAccountModeSummary("disabled", new BigNumber("25"), {
      dexes: PERPS_RISK,
      valuation: valuationFor([]),
    });

    if (summary.kind !== "manual") throw new Error("expected manual summary");
    expect(summary.spotEquityUsdc?.toFixed()).toBe("25");
    expect(summary.perpsEquityUsdc).toBeUndefined();
    expect(summary.perpsBalanceUsdc).toBeUndefined();
    expect(summary.unrealizedPnlUsdc).toBeUndefined();
    expect(summary.crossMarginRatio).toBeUndefined();
    expect(summary.maintenanceMarginUsdc).toBeUndefined();
    expect(summary.crossAccountLeverage).toBeUndefined();
  });
});
