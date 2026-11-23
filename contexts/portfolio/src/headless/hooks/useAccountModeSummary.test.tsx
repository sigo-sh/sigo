// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { useAccountModeSummary } from "./useAccountModeSummary";

let outcomeMarketDataLoading = false;
vi.mock("@sigla/outcome", () => ({
  useOutcomeUniverse: () => ({
    markets: [],
    isLoading: false,
    isMarketDataLoading: outcomeMarketDataLoading,
    isError: false,
  }),
}));
let accountMode = "disabled";
let modeIsLoading = false;
let modeIsError = false;
let spotIsLoading = false;
let spotIsError = false;
let spotBalances = [{ coin: "USDC", token: 0, total: new BigNumber("25") }];

function createDefaultPerpsData() {
  return [
    {
      dex: "",
      collateralToken: 0,
      marginSummary: {
        accountValue: new BigNumber("10"),
        totalNotionalPosition: new BigNumber("4"),
      },
      crossMarginSummary: {
        accountValue: new BigNumber("8"),
        totalNotionalPosition: new BigNumber("4"),
      },
      crossMaintenanceMargin: new BigNumber("0.8"),
      isolatedMargin: new BigNumber("2"),
      positions: [
        {
          coin: "BTC",
          marginMode: "cross" as const,
          marginUsed: new BigNumber("1"),
          unrealizedPnl: new BigNumber("1.5"),
        },
      ],
    },
  ];
}

let perpsData = createDefaultPerpsData();
let lendingSupplies:
  | ReadonlyArray<{
      readonly token: number;
      readonly oraclePx: BigNumber;
      readonly ltv: BigNumber;
    }>
  | undefined = [{ token: 150, oraclePx: new BigNumber("25"), ltv: new BigNumber("0.5") }];

vi.mock("@sigla/account", () => ({
  useAccountMode: () => ({
    data: modeIsLoading || modeIsError ? undefined : accountMode,
    isLoading: modeIsLoading,
    isError: modeIsError,
  }),
}));
vi.mock("@sigla/perps", () => ({
  usePerpsAccountRisk: () => ({
    isLoading: false,
    isError: false,
    data: perpsData,
  }),
}));
// 估值器用真家伙（只有余额那几个门被替身）：USDC 恒为 1，其余 token 当帧无价。
const { SpotUsdcMarketIndex } = await import("@sigla/spot/testing");
const valuation = new SpotUsdcMarketIndex([]).valuationWith(() => undefined);

vi.mock("@sigla/spot", () => ({
  useSpotBalanceList: () => ({
    balances: spotBalances,
    isLoading: spotIsLoading,
    isError: spotIsError,
  }),
  useSpotAccountMargin: () => ({
    portfolioMarginRatio: new BigNumber("0.81234"),
    portfolioBorrowRatios: new Map([[0, new BigNumber("1.2")]]),
    usdcToken: 0,
  }),
  useSpotUsdcValuation: () => valuation,
  useSpotLendingSupplies: () => lendingSupplies,
  useRefreshSpotAccount: () => () => Promise.resolve(),
}));

describe("useAccountModeSummary", () => {
  afterEach(() => {
    accountMode = "disabled";
    modeIsLoading = false;
    modeIsError = false;
    spotIsLoading = false;
    spotIsError = false;
    outcomeMarketDataLoading = false;
    spotBalances = [{ coin: "USDC", token: 0, total: new BigNumber("25") }];
    perpsData = createDefaultPerpsData();
    lendingSupplies = [{ token: 150, oraclePx: new BigNumber("25"), ltv: new BigNumber("0.5") }];
  });

  it("顺着 Published Language 把全 DEX 风险接入 Manual snapshot", () => {
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    expect(result.current.kind).toBe("manual");
    if (result.current.kind !== "manual") throw new Error("expected manual summary");
    expect(result.current.spotEquityUsdc?.toFixed()).toBe("25");
    expect(result.current.perpsEquityUsdc?.toFixed()).toBe("10");
    expect(result.current.perpsBalanceUsdc?.toFixed()).toBe("8.5");
    expect(result.current.unrealizedPnlUsdc?.toFixed()).toBe("1.5");
    expect(result.current.crossMarginRatio?.toFixed()).toBe("0.1");
    expect(result.current.maintenanceMarginUsdc?.toFixed()).toBe("0.8");
    expect(result.current.crossAccountLeverage?.toFixed()).toBe("0.5");
  });

  it("把 Spot collateral balances 接入 Unified 风险投影", () => {
    accountMode = "unifiedAccount";
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    if (result.current.kind !== "unified") throw new Error("expected unified summary");
    expect(result.current.unifiedAccountRatio?.toFixed(12)).toBe("0.034782608696");
    expect(result.current.unifiedAccountLeverage?.toFixed()).toBe("0.16");
  });

  it("把 Spot PM Published Language 接入 Portfolio Margin snapshot", () => {
    accountMode = "portfolioMargin";
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    if (result.current.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(result.current.portfolioMarginRatio?.toFixed()).toBe("0.81234");
    expect(result.current.portfolioMarginRiskLevel).toBe("high");
    expect(result.current.borrowCapUsed?.toFixed()).toBe("1");
    expect(result.current.portfolioAccountLeverage?.toFixed(12)).toBe("0.159999999936");
  });

  it("借贷 metadata 缺失时仍保留独立发布的 PM ratio 与 borrow cap", () => {
    accountMode = "portfolioMargin";
    lendingSupplies = undefined;
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    if (result.current.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(result.current.portfolioMarginRatio?.toFixed()).toBe("0.81234");
    expect(result.current.borrowCapUsed?.toFixed()).toBe("1");
    expect(result.current.portfolioAccountLeverage).toBeUndefined();
  });

  it("钱包或模式变化时用 loading 原子隔开旧 Unified 与新 Portfolio Margin snapshot", () => {
    accountMode = "unifiedAccount";
    const { result, rerender } = renderHook(
      ({ user }) => useAccountModeSummary(user, ACTIVE_MARKET_DATA_DEMAND),
      {
        initialProps: { user: "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address },
      },
    );
    expect(result.current.kind).toBe("unified");

    modeIsLoading = true;
    rerender({ user: "0x1111111111111111111111111111111111111111" });
    expect(result.current).toEqual({ kind: "loading" });

    modeIsLoading = false;
    accountMode = "portfolioMargin";
    spotBalances = [{ coin: "USDC", token: 0, total: new BigNumber("40") }];
    rerender({ user: "0x1111111111111111111111111111111111111111" });
    expect(result.current.kind).toBe("portfolioMargin");
    if (result.current.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(result.current.portfolioValueUsdc?.toFixed()).toBe("40");
    expect("unifiedAccountRatio" in result.current).toBe(false);
  });

  it("outcome 实时市场数据未到（meta 已恢复）时不发布组合估值，不拿缺省值去算（SIGLA-1153）", () => {
    accountMode = "portfolioMargin";
    outcomeMarketDataLoading = true;
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    if (result.current.kind !== "portfolioMargin") throw new Error("expected PM summary");
    expect(result.current.portfolioValueUsdc).toBeUndefined();
  });

  it("模式解析失败显示 unavailable，且不发布模式专属字段", () => {
    modeIsError = true;
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    expect(result.current).toEqual({ kind: "unavailable" });
  });

  it("模式已知但 Spot 失败时只让 Spot 依赖行不可用", () => {
    spotIsError = true;
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    if (result.current.kind !== "manual") throw new Error("expected manual summary");
    expect(result.current.spotEquityUsdc).toBeUndefined();
    expect(result.current.perpsEquityUsdc?.toFixed()).toBe("10");
    expect(result.current.unrealizedPnlUsdc?.toFixed()).toBe("1.5");
  });

  it("成功求值的空 Manual 账户发布合法零值，而不是 unavailable", () => {
    spotBalances = [];
    perpsData = [
      {
        dex: "",
        collateralToken: 0,
        marginSummary: {
          accountValue: new BigNumber(0),
          totalNotionalPosition: new BigNumber(0),
        },
        crossMarginSummary: {
          accountValue: new BigNumber(0),
          totalNotionalPosition: new BigNumber(0),
        },
        crossMaintenanceMargin: new BigNumber(0),
        isolatedMargin: new BigNumber(0),
        positions: [],
      },
    ];
    const { result } = renderHook(() =>
      useAccountModeSummary(
        "0x7fea6971eb1663623690edbb779a05dd9440d824",
        ACTIVE_MARKET_DATA_DEMAND,
      ),
    );

    if (result.current.kind !== "manual") throw new Error("expected manual summary");
    expect(result.current.spotEquityUsdc?.toFixed()).toBe("0");
    expect(result.current.perpsEquityUsdc?.toFixed()).toBe("0");
    expect(result.current.unrealizedPnlUsdc?.toFixed()).toBe("0");
  });
});
