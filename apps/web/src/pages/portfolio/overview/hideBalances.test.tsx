// @vitest-environment jsdom
// Portfolio 概览卡 × Hide Balances（SIGLA-1254）：开时打码「我的金额」且方向色中性化，
// 非金额字段（Max Drawdown / Account Leverage / Exchange Volume）原样照出。
import { useLayoutEffect, type ReactElement } from "react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DailyUserVolumeHistory } from "@sigla/perps";
import type { AccountModeSummary, PortfolioHistorySnapshot } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import { act, cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import type { PortfolioPageData } from "../types";
import { ChartCard } from "./ChartCard";
import { HealthCard } from "./HealthCard";
import { PerformanceCard } from "./PerformanceCard";
import { VolumeCard } from "./VolumeCard";
import { VolumeDialog } from "./VolumeDialog";

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  const ActualResponsiveContainer = actual.ResponsiveContainer;
  return {
    ...actual,
    ResponsiveContainer: ({
      children,
      onResize,
    }: {
      readonly children: ReactElement;
      readonly onResize?: (width: number, height: number) => void;
    }) => {
      useLayoutEffect(() => onResize?.(640, 240), [onResize]);
      return (
        <ActualResponsiveContainer width={640} height={240}>
          {children}
        </ActualResponsiveContainer>
      );
    },
  };
});

const HISTORY: readonly PortfolioHistorySnapshot[] = [
  {
    range: "day",
    accountValueHistory: [{ timestamp: 1_700_000_000_000, value: "10434.54" }],
    pnlHistory: [{ timestamp: 1_700_000_000_000, value: "-197.61" }],
    volumeUsdc: "33300",
  },
];

function makePortfolioData(summary?: AccountModeSummary): PortfolioPageData {
  return {
    accountAddress: "0x0000000000000000000000000000000000000000" as Address,
    overview: {
      totalEquityUsdc: "1234.56",
      tradingEquityUsdc: "1200",
      vaultEquityUsdc: "24.56",
      earnBalanceUsdc: "10",
      stakingEquityUsdc: "0",
      stakingAccountHype: "5",
      components: [],
    },
    ...(summary === undefined ? {} : { accountModeSummary: summary }),
    history: HISTORY,
    volumeHistory: [],
    activity: {
      balances: [],
      positions: [],
      openOrders: [],
      twap: [],
      tradeHistory: [],
      fundingHistory: [],
      orderHistory: [],
      interest: [],
      transfers: [],
    },
    isVolumeHistoryLoading: false,
    isVolumeHistoryError: false,
    isOverviewLoading: false,
    isHistoryLoading: false,
    isLoading: false,
    isError: false,
    onRefresh: vi.fn(),
  };
}

const MANUAL_SUMMARY: AccountModeSummary = {
  kind: "manual",
  spotEquityUsdc: new BigNumber(100),
  perpsEquityUsdc: new BigNumber(100),
  perpsBalanceUsdc: new BigNumber(100),
  unrealizedPnlUsdc: new BigNumber(0),
  crossMarginRatio: new BigNumber(0.1),
  crossMarginRiskLevel: "normal",
  maintenanceMarginUsdc: new BigNumber(42.5),
  crossAccountLeverage: new BigNumber(2),
};

const VOLUME_HISTORY: readonly DailyUserVolumeHistory[] = [
  {
    date: "2026-10-01",
    exchangeVolume: new BigNumber(1_000_000),
    weightedMakerVolume: new BigNumber(500),
    weightedTakerVolume: new BigNumber(300),
  },
];

describe("Portfolio 概览卡 × Hide Balances", () => {
  afterEach(() => {
    cleanup();
    act(() => setHideBalances(false));
  });

  it("PerformanceCard：开时 PNL / Volume / Equity 打码去色，Max Drawdown 不遮", () => {
    act(() => setHideBalances(true));
    render(
      <PerformanceCard
        range="day"
        scope="all"
        portfolioData={makePortfolioData()}
        onRangeChange={vi.fn()}
        onScopeChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("portfolio-equity-total").textContent).toContain(BALANCE_MASK);
    expect(screen.getByTestId("portfolio-equity-trading").textContent).toContain(BALANCE_MASK);
    expect(screen.getByTestId("portfolio-equity-vault").textContent).toContain(BALANCE_MASK);
    expect(screen.getByTestId("portfolio-equity-earn").textContent).toContain(BALANCE_MASK);
    expect(screen.getByTestId("portfolio-equity-staking").textContent).toContain(BALANCE_MASK);
    expect(document.body.innerHTML).not.toMatch(/text-(long|short)/);
    // Max Drawdown 是百分比不是金额，照常显示数字（本 fixture 下为 "--"，未打码）。
    expect(document.body.innerHTML).not.toContain(`Max Drawdown${BALANCE_MASK}`);
  });

  it("VolumeCard：开时 14D Volume 打码", () => {
    act(() => setHideBalances(true));
    render(<VolumeCard volume={new BigNumber(33_300)} isLoading={false} onViewVolume={vi.fn()} />);
    expect(screen.getByTestId("portfolio-14d-volume").textContent).toBe(BALANCE_MASK);
  });

  it("VolumeCard：关时原样显示", () => {
    render(<VolumeCard volume={new BigNumber(33_300)} isLoading={false} onViewVolume={vi.fn()} />);
    expect(screen.getByTestId("portfolio-14d-volume").textContent).not.toBe(BALANCE_MASK);
  });

  it("HealthCard：开时 Maintenance Margin 打码，Account Leverage 不遮", () => {
    act(() => setHideBalances(true));
    render(<HealthCard portfolioData={makePortfolioData(MANUAL_SUMMARY)} />);
    expect(screen.getByTestId("portfolio-maintenance-margin").textContent).toContain(BALANCE_MASK);
    expect(screen.getByTestId("portfolio-account-leverage").textContent).not.toContain(
      BALANCE_MASK,
    );
  });

  it("ChartCard：开时 headline / sub 打码，pnl 曲线去色", () => {
    act(() => setHideBalances(true));
    const { container } = render(
      <ChartCard
        metric="pnl"
        range="day"
        portfolioData={makePortfolioData()}
        onMetricChange={vi.fn()}
        onRangeChange={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-testid="portfolio-chart-card"]')?.textContent).toContain(
      BALANCE_MASK,
    );
    expect(container.innerHTML).not.toMatch(/text-(long|short)/);
  });

  it("VolumeDialog：开时 Your Weighted Maker/Taker 打码，Exchange Volume 不遮", () => {
    act(() => setHideBalances(true));
    render(
      <VolumeDialog
        open
        history={VOLUME_HISTORY}
        isLoading={false}
        isError={false}
        onOpenChange={vi.fn()}
      />,
    );
    const row = screen.getAllByRole("row")[1]!;
    const cells = within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent ?? "");
    expect(cells[1]).not.toBe(BALANCE_MASK);
    expect(cells[2]).toBe(BALANCE_MASK);
    expect(cells[3]).toBe(BALANCE_MASK);
  });
});
