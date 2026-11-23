import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import type { PortfolioHistoryRange, PortfolioHistorySnapshot } from "@sigla/portfolio";
import { formatFeeRate } from "@sigla/portfolio/shell";
import { summarizePortfolioHistory } from "@sigla/portfolio/testing";
import type { Address } from "@sigla/shared-kernel";

import { formatCompactUsd } from "@/platform/format/amountFormat";

import type { ChartMetric, ChartRange, PortfolioPageData } from "../types";
import {
  chartHistorySnapshot,
  getAccountHealthDisplay,
  getChartDisplay,
  getEquitySummary,
} from "./displays";

const EMPTY_ACTIVITY = {
  balances: [],
  positions: [],
  openOrders: [],
  twap: [],
  tradeHistory: [],
  fundingHistory: [],
  orderHistory: [],
  interest: [],
  transfers: [],
} as const;

const HISTORY_RANGES: readonly PortfolioHistoryRange[] = [
  "day",
  "week",
  "month",
  "allTime",
  "perpDay",
  "perpWeek",
  "perpMonth",
  "perpAllTime",
];

const HISTORY = HISTORY_RANGES.map<PortfolioHistorySnapshot>((range, index) => ({
  range,
  accountValueHistory: [
    {
      timestamp: 1_700_000_000_000 + index,
      value: `${index + 1}01.123456789`,
    },
  ],
  pnlHistory: [
    {
      timestamp: 1_800_000_000_000 + index,
      value: `-${index + 1}0.987654321`,
    },
  ],
  volumeUsdc: "0",
}));

function makePortfolioData(): PortfolioPageData {
  return {
    accountAddress: "0x0000000000000000000000000000000000000000" as Address,
    overview: {
      totalEquityUsdc: "1234.56",
      tradingEquityUsdc: "1200",
      vaultEquityUsdc: "24.56",
      earnBalanceUsdc: "10",
      stakingEquityUsdc: "0",
      stakingAccountHype: "0",
      components: [],
    },
    history: HISTORY,
    volumeHistory: [],
    activity: EMPTY_ACTIVITY,
    isVolumeHistoryLoading: false,
    isVolumeHistoryError: false,
    isOverviewLoading: false,
    isHistoryLoading: false,
    isLoading: false,
    isError: false,
    onRefresh: vi.fn(),
  };
}

/** 生产同口径：卡片先挑快照，窗口摘要经 `portfolioHistorySummaryOf`（内核同一份公式）。 */
function chartDisplayOf(
  metric: ChartMetric,
  range: ChartRange,
  portfolioData: PortfolioPageData,
): ReturnType<typeof getChartDisplay> {
  const snapshot = chartHistorySnapshot(metric, range, portfolioData);
  return getChartDisplay(
    metric,
    range,
    portfolioData,
    snapshot === undefined ? undefined : summarizePortfolioHistory(snapshot),
  );
}

describe("getChartDisplay", () => {
  it.each<
    readonly [
      metric: ChartMetric,
      range: ChartRange,
      expectedSnapshotIndex: number,
      expectedSeries: "account" | "pnl",
    ]
  >([
    ["value", "day", 0, "account"],
    ["value", "week", 1, "account"],
    ["value", "month", 2, "account"],
    ["value", "allTime", 3, "account"],
    ["pnl", "day", 0, "pnl"],
    ["pnl", "week", 1, "pnl"],
    ["pnl", "month", 2, "pnl"],
    ["pnl", "allTime", 3, "pnl"],
    ["perps-pnl", "day", 4, "pnl"],
    ["perps-pnl", "week", 5, "pnl"],
    ["perps-pnl", "month", 6, "pnl"],
    ["perps-pnl", "allTime", 7, "pnl"],
  ])("为 %s / %s 保留对应历史点", (metric, range, expectedSnapshotIndex, expectedSeries) => {
    const display = chartDisplayOf(metric, range, makePortfolioData());
    const snapshot = HISTORY[expectedSnapshotIndex];
    const sourcePoint =
      expectedSeries === "account" ? snapshot?.accountValueHistory[0] : snapshot?.pnlHistory[0];

    if (!sourcePoint) throw new Error("测试夹具缺少历史点");
    expect(display.points).toHaveLength(1);
    expect(display.points[0]).toMatchObject({
      timestamp: sourcePoint.timestamp,
      rawValue: sourcePoint.value,
    });
    expect(display.points[0]?.plotValue).toBeTypeOf("number");
  });

  it("没有历史数据时不伪造缺少时间戳的图表点", () => {
    const display = chartDisplayOf("value", "month", {
      ...makePortfolioData(),
      history: [],
    });

    expect(display.points).toEqual([]);
  });

  it("Account Value headline 只读历史快照末点，不用实时 Total Equity 回填", () => {
    const portfolioData = makePortfolioData();
    const display = chartDisplayOf("value", "month", {
      ...portfolioData,
      overview: { ...portfolioData.overview, totalEquityUsdc: "999999" },
    });

    expect(display.headline).toBe("$301.12");
    expect(display.headline).not.toBe("$999,999.00");
    expect(chartDisplayOf("value", "month", { ...portfolioData, history: [] }).headline).toBe("--");
  });
});

describe("getEquitySummary", () => {
  it("固定展示 Total / Trading / Vault / Earn 四个 HL 摘要字段", () => {
    const display = getEquitySummary({
      ...makePortfolioData(),
      overview: {
        ...makePortfolioData().overview,
        totalEquityUsdc: "1024.50569891",
        tradingEquityUsdc: "1000",
        vaultEquityUsdc: "7.25",
        earnBalanceUsdc: "10.00569891",
      },
    });

    expect(display.total).toBe("$1,024.51");
    expect(display.trading).toBe("$1,000.00");
    expect(display.vault).toBe("$7.25");
    expect(display.earn).toBe("$10.01");
  });

  it("成功空值显示 $0.00，unknown 子值与 Total 都显示 --", () => {
    const portfolioData = makePortfolioData();
    expect(
      getEquitySummary({
        ...portfolioData,
        overview: { ...portfolioData.overview, earnBalanceUsdc: "0" },
      }).earn,
    ).toBe("$0.00");
    expect(
      getEquitySummary({
        ...portfolioData,
        overview: {
          ...portfolioData.overview,
          totalEquityUsdc: undefined,
          earnBalanceUsdc: undefined,
        },
      }),
    ).toMatchObject({ total: "--", earn: "--" });
  });
});

describe("getAccountHealthDisplay", () => {
  it("manual 账户取 cross 口径：ratio ×100、杠杆两位小数、风险档映射状态", () => {
    const display = getAccountHealthDisplay({
      kind: "manual",
      spotEquityUsdc: new BigNumber("100"),
      perpsEquityUsdc: new BigNumber("50"),
      perpsBalanceUsdc: new BigNumber("48"),
      unrealizedPnlUsdc: new BigNumber("2"),
      crossMarginRatio: new BigNumber("0.12345"),
      crossMarginRiskLevel: "normal",
      maintenanceMarginUsdc: new BigNumber("6.1725"),
      crossAccountLeverage: new BigNumber("2.4"),
    });

    expect(display).toEqual({
      status: "healthy",
      marginRatio: "12.35%",
      marginRatioWidth: "12.35%",
      maintenanceMargin: "$6.17",
      accountLeverage: "2.40x",
    });
  });

  it("unified 高风险：状态 atRisk，进度条 clamp 到 100%", () => {
    const display = getAccountHealthDisplay({
      kind: "unified",
      portfolioValueUsdc: new BigNumber("100"),
      unifiedAccountRatio: new BigNumber("1.2"),
      unifiedAccountRiskLevel: "high",
      unrealizedPnlUsdc: undefined,
      perpsMaintenanceMarginUsdc: undefined,
      unifiedAccountLeverage: undefined,
    });

    expect(display).toEqual({
      status: "atRisk",
      marginRatio: "120.00%",
      marginRatioWidth: "100.00%",
      maintenanceMargin: "--",
      accountLeverage: "--",
    });
  });

  it("loading / unavailable / 未传时全部占位，不伪造健康度", () => {
    for (const summary of [undefined, { kind: "loading" }, { kind: "unavailable" }] as const) {
      expect(getAccountHealthDisplay(summary)).toEqual({
        status: undefined,
        marginRatio: "--",
        marginRatioWidth: "0%",
        maintenanceMargin: "--",
        accountLeverage: "--",
      });
    }
  });
});

describe("Portfolio fee card formatting", () => {
  it("与官方 Intl compact（maximumFractionDigits: 1）逐字一致，覆盖档位与进位边界", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["0", "$0"],
      ["0.05", "$0.1"],
      ["177.54", "$177.5"],
      ["177.55", "$177.6"],
      ["999.49", "$999.5"],
      ["999.95", "$1K"],
      ["1050", "$1.1K"],
      ["6000", "$6K"],
      ["123456", "$123.5K"],
      ["999950", "$1M"],
      ["1234567", "$1.2M"],
      ["2500000000", "$2.5B"],
      ["3000000000000", "$3T"],
      ["-1234", "-$1.2K"],
    ];
    for (const [input, expected] of cases) {
      expect(formatCompactUsd(new BigNumber(input))).toBe(expected);
    }
    expect(formatCompactUsd(undefined)).toBe("--");
  });

  it("把 decimal fee ratio 显示为四位百分比，缺失时保持占位", () => {
    expect(formatFeeRate("0.00045")).toBe("0.0450%");
    expect(formatFeeRate("0.00015")).toBe("0.0150%");
    expect(formatFeeRate(undefined)).toBe("--");
  });
});
