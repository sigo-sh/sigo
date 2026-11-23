// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { DailyUserVolumeHistory } from "@sigla/perps";
import { safeBN, type Address } from "@sigla/shared-kernel";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { PortfolioPage } from "./PortfolioPage";
import { activatePortfolioTestI18n, installPortfolioDomMocks } from "./testing/portfolioTestSetup";
import type { PortfolioPageData } from "./types";

installPortfolioDomMocks();

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { readonly children: ReactNode }) => children,
}));

const activityPanel = vi.hoisted(() => ({
  props: [] as Array<{
    readonly address: string | undefined;
    readonly kind: string;
    readonly host: string;
    readonly initialTab: string | undefined;
  }>,
}));

// 共用账户活动面板有自己的测试；这里只断言 Portfolio 交给它的参数，并把追加 tab 的内容原样渲染出来。
// FeeDialog 自带 staking 读源（useStakingSummary 需 StakingRuntime），本页测试不涉其内容。
vi.mock("./overview/FeeDialog", () => ({ FeeDialog: () => null }));
// Referral 卡自带 referrals 读源与路由，行为见 ReferralCard.test。
vi.mock("./overview/ReferralCard", () => ({ ReferralCard: () => null }));

// 顶栏账户类型弹窗自带账户读源，顶栏行为见 PortfolioHeaderActions.test。
vi.mock("@/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/account")>()),
  AccountTypeDialog: () => null,
  OwnAccountActivityView: ({
    address,
    kind,
    host,
    initialTab,
    extraTabs = [],
  }: {
    readonly address: string | undefined;
    readonly kind: string;
    readonly host: string;
    readonly initialTab?: string;
    readonly extraTabs?: ReadonlyArray<{
      readonly value: string;
      readonly label: ReactNode;
      readonly content: ReactNode;
    }>;
  }) => {
    activityPanel.props.push({ address, kind, host, initialTab });
    return (
      <div data-testid="account-activity-stub">
        {extraTabs.map((tab) => (
          <section key={tab.value} aria-label={tab.value}>
            <h3>{tab.label}</h3>
            {tab.content}
          </section>
        ))}
      </div>
    );
  },
}));

beforeAll(() => activatePortfolioTestI18n(i18n));

const renderWithI18n = (node: ReactNode) =>
  render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>{node}</TooltipProvider>
    </I18nProvider>,
  );

afterEach(cleanup);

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

const LEDGER_ACTIVITY = {
  ...EMPTY_ACTIVITY,
  interest: [
    {
      id: "interest-1",
      time: "9/23/2026 - 08:00:00",
      token: "USDC",
      paid: "$0.00",
      paidTone: "neutral" as const,
      earned: "+$0.42",
      earnedTone: "up" as const,
      earnedValue: "0.42",
    },
  ],
  transfers: [
    {
      id: "transfer-1",
      time: "9/22/2026 - 14:02:11",
      status: "Completed",
      statusTone: "up" as const,
      action: "deposit" as const,
      actionKind: "deposit" as const,
      source: "arbitrum" as const,
      destination: "trading" as const,
      counterpartyAddress: null,
      valueChange: "+10,000 USDC",
      valueChangeTone: "up" as const,
      fee: "$0.00",
      hash: "0xabc",
      hasExplorerLink: true,
      bridgeExplorerTxUrl: null,
      valueChangeValue: "+10000",
      valueChangeAsset: "USDC",
      feeValue: null,
      feeAsset: "USDC",
    },
  ],
};

const VOLUME_HISTORY: readonly DailyUserVolumeHistory[] = Array.from({ length: 14 }, (_, index) => {
  const day = 22 - index;
  return {
    date: `2026-08-${String(day).padStart(2, "0")}`,
    exchangeVolume: safeBN(`${day}.01`),
    weightedMakerVolume: safeBN(`${day}.02`),
    weightedTakerVolume: safeBN(`${day}.03`),
  };
});

function makePortfolioData(overrides: Partial<PortfolioPageData> = {}): PortfolioPageData {
  return {
    accountAddress: "0x0000000000000000000000000000000000000000" as Address,
    overview: {
      totalEquityUsdc: "1234.56",
      tradingEquityUsdc: "1100.56",
      vaultEquityUsdc: "124",
      earnBalanceUsdc: "10",
      stakingEquityUsdc: "0",
      stakingAccountHype: "0",
      components: [
        { component: "trading", equityUsdc: "1100.56" },
        { component: "vaults", equityUsdc: "124" },
        { component: "earn", equityUsdc: "10" },
      ],
    },
    history: [
      {
        range: "month",
        accountValueHistory: [
          { timestamp: 1, value: "1000" },
          { timestamp: 2, value: "1234.56" },
        ],
        pnlHistory: [{ timestamp: 2, value: "42.5" }],
        volumeUsdc: "9876.5",
      },
    ],
    volumeHistory: VOLUME_HISTORY,
    userFeeOverview: {
      rollingVolumeUsdc: safeBN("6000"),
      perps: { takerRate: "0.00045", makerRate: "0.00015" },
      spot: { takerRate: "0.0007", makerRate: "0.0004" },
    },
    isVolumeHistoryLoading: false,
    isVolumeHistoryError: false,
    activity: LEDGER_ACTIVITY,
    isOverviewLoading: false,
    isHistoryLoading: false,
    isLoading: false,
    isError: false,
    onRefresh: vi.fn(),
    ...overrides,
  };
}

describe("PortfolioPage", () => {
  it("活动区挂共用面板（perp、Portfolio 宿主，注入当前账户地址），?tab= 深链映射到面板的 tab value", () => {
    activityPanel.props.length = 0;
    const { unmount } = renderWithI18n(
      <PortfolioPage
        initialTab="open-orders"
        portfolioData={makePortfolioData()}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );
    expect(activityPanel.props.at(-1)).toEqual({
      address: "0x0000000000000000000000000000000000000000",
      kind: "perp",
      host: "portfolio",
      initialTab: "orders",
    });
    unmount();

    renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData()}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );
    expect(activityPanel.props.at(-1)).toEqual({
      address: "0x0000000000000000000000000000000000000000",
      kind: "perp",
      host: "portfolio",
      initialTab: undefined,
    });
  });

  it("追加 Interest / Deposits & Withdrawals 两个 tab 并渲染各自账本行", () => {
    renderWithI18n(
      <PortfolioPage
        initialTab="interest"
        portfolioData={makePortfolioData()}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    const interest = screen.getByRole("region", { name: "interest" });
    expect(within(interest).getByText("Interest")).toBeTruthy();
    expect(within(interest).getByText("+$0.42").className).toContain("text-long");

    const transfers = screen.getByRole("region", { name: "deposits-withdrawals" });
    expect(within(transfers).getByText("Deposits & Withdrawals")).toBeTruthy();
    expect(within(transfers).getByText("Completed")).toBeTruthy();
    expect(within(transfers).getByText("+10,000 USDC")).toBeTruthy();
  });

  it("账本 tab 的加载 / 错误 / 空态：错误可重试，不伪造行", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const { unmount } = renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData({ activity: EMPTY_ACTIVITY, isError: true, onRefresh })}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );
    await user.click(screen.getAllByRole("button", { name: "Retry" })[0]!);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    unmount();

    const loading = renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData({ activity: EMPTY_ACTIVITY, isLoading: true })}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );
    expect(screen.getByTestId("portfolio-interest-loading")).toBeTruthy();
    loading.unmount();

    renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData({ activity: EMPTY_ACTIVITY })}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );
    expect(screen.getAllByText("No data yet")).toHaveLength(2);
    // 已加载、无数据：两张账本表照常出表头（Interest 4 列 + Deposits & Withdrawals 7 列），空态在表头下。
    expect(screen.getAllByRole("columnheader")).toHaveLength(11);
    expect(screen.getByTestId("portfolio-interest-empty").closest("td")?.colSpan).toBe(4);
    expect(screen.getByTestId("portfolio-transfers-empty").closest("td")?.colSpan).toBe(7);
  });

  it("传入 live portfolioData 时首屏总览使用真实接口数据", () => {
    renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData()}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    expect(screen.getAllByText("$1,234.56")).toHaveLength(2);
    expect(screen.getByText("$1,100.56")).toBeTruthy();
    expect(screen.getByText("$10.00")).toBeTruthy();
    expect(screen.getByText("Total Equity")).toBeTruthy();
    expect(screen.getByText("Trading Equity")).toBeTruthy();
    expect(screen.getByText("Earn Balance")).toBeTruthy();
    expect(screen.getByText("Vault Equity")).toBeTruthy();
    expect(screen.getByText("+$42.50")).toBeTruthy();
  });

  it("支持费用市场切换和历史弹窗", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData()}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    expect(screen.getByText("$6K")).toBeTruthy();
    expect(screen.getByText("Fees (Taker / Maker)")).toBeTruthy();
    expect(screen.getByText("0.0450% / 0.0150%")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Perps" }));
    await user.click(screen.getByRole("menuitem", { name: "Spot" }));

    expect(screen.getByRole("button", { name: "Spot" })).toBeTruthy();
    expect(screen.getByText("0.0700% / 0.0400%")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "View volume" }));

    const dialog = screen.getByRole("dialog", { name: "Your Volume History" });
    expect(within(dialog).getAllByRole("row")).toHaveLength(15);
    expect(within(dialog).getByText("2026-08-22")).toBeTruthy();
    expect(within(dialog).getByText("$22.01")).toBeTruthy();
    expect(within(dialog).getByText("$22.02")).toBeTruthy();
    expect(within(dialog).getByText("$22.03")).toBeTruthy();
    expect(within(dialog).queryByText("2026-08-23")).toBeNull();
    expect(within(dialog).queryByText("2026-06-20")).toBeNull();
  });

  it("userFees 不可用时 Volume 与 Fees 保持真实空态", () => {
    const { userFeeOverview: _userFeeOverview, ...portfolioData } = makePortfolioData();
    renderWithI18n(
      <PortfolioPage portfolioData={portfolioData} onDeposit={vi.fn()} onWithdraw={vi.fn()} />,
    );

    const volumeCard = screen.getByTestId("portfolio-volume-card");
    const feesCard = screen.getByTestId("portfolio-fees-card");
    expect(within(volumeCard).getByText("--")).toBeTruthy();
    expect(within(feesCard).getByText("-- / --")).toBeTruthy();
  });

  it("首屏取数中：各卡数值位换骨架、图表换转圈占位（稿 10-04），不显示数值或 --", () => {
    renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData({
          accountModeSummary: { kind: "loading" },
          isVolumeHistoryLoading: true,
          isOverviewLoading: true,
          isHistoryLoading: true,
        })}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    const skeletonsIn = (element: HTMLElement) =>
      element.querySelectorAll('[data-slot="skeleton"]').length;
    const volumeCard = screen.getByTestId("portfolio-volume-card");
    const feesCard = screen.getByTestId("portfolio-fees-card");
    const healthCard = screen.getByTestId("portfolio-health-card");
    for (const card of [
      volumeCard,
      feesCard,
      healthCard,
      screen.getByTestId("portfolio-chart-card"),
    ]) {
      expect(card.getAttribute("aria-busy")).toBe("true");
    }
    expect(skeletonsIn(volumeCard)).toBe(1);
    expect(screen.queryByText("$6K")).toBeNull();
    expect(skeletonsIn(feesCard)).toBe(1);
    expect(screen.queryByText("0.0450% / 0.0150%")).toBeNull();
    // 状态 + Margin Ratio + 维持保证金 + 账户杠杆
    expect(skeletonsIn(healthCard)).toBe(4);
    expect(within(healthCard).queryByText("--")).toBeNull();
    expect(skeletonsIn(screen.getByTestId("portfolio-equity-total"))).toBe(1);
    expect(screen.queryByText("$1,234.56")).toBeNull();
    const drawdownRow = screen.getByText("Max Drawdown").closest("div");
    if (!drawdownRow) throw new Error("测试夹具缺少 Performance 行");
    expect(skeletonsIn(drawdownRow)).toBe(1);
    expect(screen.getByTestId("portfolio-chart-loading")).toBeTruthy();
    expect(screen.queryByTestId("portfolio-history-chart")).toBeNull();
  });

  it.each([
    {
      name: "loading",
      overrides: { volumeHistory: [], isVolumeHistoryLoading: true },
    },
    {
      name: "no account",
      overrides: { accountAddress: undefined, volumeHistory: [] },
    },
    {
      name: "error",
      overrides: { volumeHistory: [], isVolumeHistoryError: true },
    },
  ])("Volume History 在 $name 状态不显示 design fixture", async ({ overrides }) => {
    const user = userEvent.setup();
    renderWithI18n(
      <PortfolioPage
        portfolioData={makePortfolioData(overrides)}
        onDeposit={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "View volume" }));

    const dialog = screen.getByRole("dialog", { name: "Your Volume History" });
    expect(within(dialog).queryByText("2026-06-20")).toBeNull();
    expect(within(dialog).queryByText("$4,836,245.65")).toBeNull();
  });

  it("触发全局出入金回调", async () => {
    const user = userEvent.setup();
    const onDeposit = vi.fn();
    const onWithdraw = vi.fn();
    renderWithI18n(
      <PortfolioPage
        initialTab="balances"
        portfolioData={makePortfolioData()}
        onDeposit={onDeposit}
        onWithdraw={onWithdraw}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Deposit" }));
    await user.click(screen.getByRole("button", { name: "Withdraw" }));

    expect(onDeposit).toHaveBeenCalledTimes(1);
    expect(onWithdraw).toHaveBeenCalledTimes(1);
  });
});
