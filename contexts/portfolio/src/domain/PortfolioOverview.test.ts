import { describe, expect, it } from "vitest";

import { buildPortfolioOverview, earnCountsTowardTotalEquity } from "./PortfolioOverview";

const NO_STAKING = { delegatedHype: "0.0", undelegatedHype: "0.0", pendingWithdrawalHype: "0.0" };

describe("buildPortfolioOverview", () => {
  it("Unified 余额只估值一次，不把别名为 Spot USDC 的 Perps equity 重复相加", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      perpsAccountValueUsdc: "581.004216",
      spotBalances: [
        { coin: "USDC", total: "938.62836119", markPx: "1" },
        { coin: "OTHER", total: "18.519150561888", markPx: "1" },
      ],
      vaultEquities: [],
      earnBalanceUsdc: "0",
      stakingHoldings: NO_STAKING,
    });

    expect(overview.tradingEquityUsdc).toBe("957.147511751888");
    expect(overview.totalEquityUsdc).toBe("957.147511751888");
    expect(overview.totalEquityUsdc).not.toBe("1538.151727751888");
  });

  it("Portfolio Margin 估值多抵押资产和负余额，不加 individual Perps state", () => {
    const overview = buildPortfolioOverview({
      accountMode: "portfolioMargin",
      perpsAccountValueUsdc: "999999",
      spotBalances: [
        { coin: "USDC", total: "-50", markPx: "1" },
        { coin: "HYPE", total: "2", markPx: "25" },
        { coin: "BTC", total: "0.1", markPx: "100000" },
      ],
      vaultEquities: [{ equityUsd: "7.25" }],
      earnBalanceUsdc: "10.00569891",
      stakingHoldings: NO_STAKING,
    });

    expect(overview.tradingEquityUsdc).toBe("10000");
    // PM：supplied 已含在 spot 余额里，Total Equity 不再加 Earn（SIGLA-1159）。
    expect(overview.totalEquityUsdc).toBe("10007.25");
    // Earn Balance 本身照常读出与展示，只是不参与求和。
    expect(overview.earnBalanceUsdc).toBe("10.00569891");
    expect(overview.components).toContainEqual({ component: "earn", equityUsdc: "10.00569891" });
  });

  it.each([{ earnBalanceUsdc: undefined }, { earnBalanceUsdc: "abc" }])(
    "Portfolio Margin 下 Earn 缺失 / 损坏（$earnBalanceUsdc）不挡 Total Equity",
    ({ earnBalanceUsdc }) => {
      const overview = buildPortfolioOverview({
        accountMode: "portfolioMargin",
        spotBalances: [{ coin: "USDC", total: "100", markPx: "1" }],
        vaultEquities: [{ equityUsd: "5" }],
        ...(earnBalanceUsdc === undefined ? {} : { earnBalanceUsdc }),
        stakingHoldings: NO_STAKING,
      });

      expect(overview.totalEquityUsdc).toBe("105");
      expect(overview.earnBalanceUsdc).toBeUndefined();
    },
  );

  it("Unified 下 Earn 缺失 ⇒ Total Equity unknown（保持现状）", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "USDC", total: "100", markPx: "1" }],
      vaultEquities: [],
      stakingHoldings: NO_STAKING,
    });

    expect(overview.totalEquityUsdc).toBeUndefined();
  });

  it("earnCountsTowardTotalEquity：仅 Portfolio Margin 为 false", () => {
    expect(earnCountsTowardTotalEquity("portfolioMargin")).toBe(false);
    for (const mode of [
      "unifiedAccount",
      "disabled",
      "default",
      "dexAbstraction",
      undefined,
    ] as const) {
      expect(earnCountsTowardTotalEquity(mode)).toBe(true);
    }
  });

  it.each(["disabled", "default", "dexAbstraction"] as const)(
    "%s 按 Manual/Standard 口径累加独立 Perps 与 Spot equity",
    (accountMode) => {
      const overview = buildPortfolioOverview({
        accountMode,
        perpsAccountValueUsdc: "100.25",
        spotBalances: [{ coin: "USDC", total: "50.5", markPx: "1" }],
        vaultEquities: [{ equityUsd: "7.25" }],
        earnBalanceUsdc: "2",
        stakingHoldings: NO_STAKING,
      });

      expect(overview.tradingEquityUsdc).toBe("150.75");
      expect(overview.totalEquityUsdc).toBe("160");
      expect(overview.components).toEqual([
        { component: "trading", equityUsdc: "150.75" },
        { component: "vaults", equityUsdc: "7.25" },
        { component: "earn", equityUsdc: "2" },
        { component: "staking", equityUsdc: "0" },
      ]);
    },
  );

  it("Total Equity = Trading + Vault + Earn + Staking USD 估值（ADR-0170）", () => {
    const overview = buildPortfolioOverview({
      accountMode: "disabled",
      perpsAccountValueUsdc: "1",
      spotBalances: [
        { coin: "USDC", total: "2", markPx: "1" },
        { coin: "HYPE", total: "1", markPx: "50" },
      ],
      vaultEquities: [{ equityUsd: "3" }],
      earnBalanceUsdc: "4",
      stakingHoldings: {
        delegatedHype: "0.1",
        undelegatedHype: "0.2",
        pendingWithdrawalHype: "0.3",
      },
      hypeMarkUsdc: "50",
    });

    expect(overview).toMatchObject({
      tradingEquityUsdc: "53",
      vaultEquityUsdc: "3",
      earnBalanceUsdc: "4",
      stakingEquityUsdc: "30",
      stakingAccountHype: "0.6",
      totalEquityUsdc: "90",
    });
  });

  it("0x7FEA testnet 同帧对账：委托 0.1 HYPE × 56.537 补上官方 Total Equity 的 $5.65 差额", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "USDC", total: "10708.63", markPx: "1" }],
      vaultEquities: [{ equityUsd: "0" }],
      earnBalanceUsdc: "10",
      stakingHoldings: {
        delegatedHype: "0.1",
        undelegatedHype: "0.0",
        pendingWithdrawalHype: "0.0",
      },
      hypeMarkUsdc: "56.537",
    });

    expect(overview.totalEquityUsdc).toBe("10724.2837");
  });

  it("staking 来源未知时 Total Equity 保持 unknown，不吐少算的部分合计", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "USDC", total: "25", markPx: "1" }],
      vaultEquities: [],
      earnBalanceUsdc: "0",
    });

    expect(overview.tradingEquityUsdc).toBe("25");
    expect(overview.stakingEquityUsdc).toBeUndefined();
    expect(overview.stakingAccountHype).toBeUndefined();
    expect(overview.totalEquityUsdc).toBeUndefined();
  });

  it("持有 staking HYPE 但 HYPE 价缺帧时 Total Equity 保持 unknown", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "USDC", total: "25", markPx: "1" }],
      vaultEquities: [],
      earnBalanceUsdc: "0",
      stakingHoldings: {
        delegatedHype: "0.1",
        undelegatedHype: "0.0",
        pendingWithdrawalHype: "0.0",
      },
    });

    expect(overview.stakingEquityUsdc).toBeUndefined();
    expect(overview.totalEquityUsdc).toBeUndefined();
    // HYPE 数量本身不依赖价格：Staking Account 行照常可知
    expect(overview.stakingAccountHype).toBe("0.1");
  });

  it("必需切片 unknown 时 Total Equity 保持 unknown，已知子值仍独立发布", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "USDC", total: "25", markPx: "1" }],
      vaultEquities: [{ equityUsd: "3" }],
    });

    expect(overview.tradingEquityUsdc).toBe("25");
    expect(overview.vaultEquityUsdc).toBe("3");
    expect(overview.earnBalanceUsdc).toBeUndefined();
    expect(overview.totalEquityUsdc).toBeUndefined();
  });

  it("非零余额缺权威 mark 时 Trading/Total Equity 保持 unknown，不静默少算", () => {
    const overview = buildPortfolioOverview({
      accountMode: "portfolioMargin",
      spotBalances: [
        { coin: "USDC", total: "8", markPx: "1" },
        { coin: "UNKNOWN", total: "100", markPx: null },
      ],
      vaultEquities: [],
      earnBalanceUsdc: "0",
      stakingHoldings: NO_STAKING,
    });

    expect(overview.tradingEquityUsdc).toBeUndefined();
    expect(overview.totalEquityUsdc).toBeUndefined();
  });

  it("缺 mark 的零余额是合法空值，各空切片发布真实零", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "UNKNOWN", total: "0", markPx: null }],
      vaultEquities: [],
      earnBalanceUsdc: "0",
      stakingHoldings: NO_STAKING,
    });

    expect(overview.tradingEquityUsdc).toBe("0");
    expect(overview.totalEquityUsdc).toBe("0");
  });

  it("spot 估值全程 BigNumber，避免 0.1 × 2311 浮点漂移", () => {
    const overview = buildPortfolioOverview({
      accountMode: "unifiedAccount",
      spotBalances: [{ coin: "HYPE", total: "0.1", markPx: "2311" }],
      vaultEquities: [],
      earnBalanceUsdc: "0",
      stakingHoldings: NO_STAKING,
    });

    expect(overview.totalEquityUsdc).toBe("231.1");
    expect(overview.totalEquityUsdc).not.toBe("231.10000000000002");
  });
});
