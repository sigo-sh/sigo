// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  clearinghouseStateWireOf,
  createTestPerpsRuntime,
} from "@sigla/perps/testing";
import type { AccountModeSummary } from "@sigla/portfolio";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, type Address } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import {
  act,
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { AccountModeSummaryContent } from "./AccountModeSummaryContent";
import { AccountSummaryView } from "./AccountSummaryView";

/**
 * 两层被测面：
 * - 摘要卡**展示契约**（字段顺序 / 格式 / 风险语义 / tooltip / 模式切换）：给定 `AccountModeSummary` 渲染
 *   `AccountModeSummaryContent`（即 `AccountSummaryView` 卡体里那一块），摘要由各用例直接摆。投影本身
 *   （模式 → 字段）归 `@sigla/portfolio` 的 `accountModeSummary` 单测。
 * - **容器接线**（操作区 / Perps ⇄ Spot 可见性 / 换主钱包重挂载 / 模式未到）：真 `AccountSummaryView` 跑真
 *   hook——会话与账户模式走 `TestAccountProvider`（HL `userAbstraction` 替身），perps / spot / outcome 读走
 *   fake runtime（ADR-0323 §5，不 mock 包根）。
 */
const accountModeSummaryMock = vi.fn<() => AccountModeSummary>();

/** 每次渲染现读摆设（`use` 前缀：React Compiler 不把它当可缓存的纯值，rerender 换态才生效）。 */
function useSummaryFixture(): AccountModeSummary {
  return accountModeSummaryMock();
}

/** 卡体同一块渲染（容器里 `trade-account-summary` 区包着它）。 */
function SummaryCard() {
  return (
    <div data-testid="trade-account-summary">
      <AccountModeSummaryContent summary={useSummaryFixture()} hideBalances={false} />
    </div>
  );
}

function render(element: ReactElement) {
  return renderWithI18n(<TooltipProvider>{element}</TooltipProvider>);
}

function rerenderSummaryCard(rerender: (element: ReactElement) => void) {
  rerender(
    <TooltipProvider>
      <SummaryCard />
    </TooltipProvider>,
  );
}

const MASTER = asAddress("0x00000000000000000000000000000000000000aa");
const NEXT_MASTER = asAddress("0x00000000000000000000000000000000000000bb");

const USDC_TOKEN: SpotTokenMetadata = {
  name: "USDC",
  displayName: "USDC",
  index: 0,
  szDecimals: 8,
  tokenId: "0xeb62eee3685fc4c43992febcd9e75443",
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: false,
};

/** 空仓 perps 账户的 `clearinghouseState` wire。 */
function emptyClearinghouseState() {
  return clearinghouseStateWireOf(
    new AccountSummary({
      address: MASTER,
      accountValue: "0",
      totalMarginUsed: "0",
      withdrawable: "0",
      positions: [],
    }),
  );
}

interface ViewSetup {
  /** 当前会话的主钱包；`null` = 未连接。 */
  readonly account?: Address | null;
  /** HL `userAbstraction` 回包；`undefined` = 一直不回（模式未到）。 */
  readonly mode?: AccountAbstractionMode;
  /** 各地址的 spot USDC 总额（`spotClearinghouseState` 替身按 user 作答）；缺省 0。 */
  readonly spotUsdc?: Readonly<Record<string, string>>;
}

/**
 * 真 `AccountSummaryView`：会话 / 模式走 `TestAccountProvider`，perps / spot / outcome 读走 fake runtime。
 * provider 走 `wrapper`（`rerender` 同样留在作用域内）；`account` 改由 `rerenderView` 换。
 */
function renderView(ui: ReactElement, { account = MASTER, mode, spotUsdc = {} }: ViewSetup = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // perps 账户风险（全 DEX 持仓帧）缺一不算：主 DEX 名单 + 当前主钱包的空仓帧（换钱包后由 `switchAccount` 补推）。
  const perps = createTestPerpsRuntime({
    markets: [{ coin: "BTC" }],
    ...(account === null
      ? {}
      : { address: account, clearinghouseStates: [["", emptyClearinghouseState()]] as const }),
  });
  const spot = createTestSpotRuntime({
    tokens: [USDC_TOKEN],
    info: {
      spotClearinghouseState: (params: { readonly user: string }) => ({
        balances: [
          {
            coin: "USDC",
            token: 0,
            total: spotUsdc[params.user.toLowerCase()] ?? "0",
            hold: "0",
            entryNtl: "0",
          },
        ],
      }),
    },
  });
  // outcome 估值行情（`spotAssetCtxs` + 含 outcome coin 的 `allMids`）到了才算可估值，见 `outcomeMarketDataArrives`。
  const outcomeSdk = new FakeSubscriptionClient();
  const outcome = createTestOutcomeRuntime({ subscriptions: outcomeSdk });
  let current: Address | null = account;
  const userAbstraction = () =>
    mode === undefined ? new Promise<never>(() => undefined) : Promise.resolve(mode);
  const view = renderWithI18n(ui, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(perpsRuntimeSlot, perps),
            bindRuntime(spotRuntimeSlot, spot),
            bindRuntime(outcomeRuntimeSlot, outcome),
          ]}
        >
          <TestAccountProvider account={current} accountMode={{ info: { userAbstraction } }}>
            <TooltipProvider>{children}</TooltipProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    ),
  });
  return {
    ...view,
    /** outcome 行情首帧到达（Portfolio Value 的 outcome 估值输入就绪）。 */
    outcomeMarketDataArrives: async () => {
      await act(async () => undefined);
      act(() => {
        outcomeSdk.push("spotAssetCtxs", undefined, []);
        outcomeSdk.push("allMids", undefined, { mids: { "#10": "0.5" } });
      });
    },
    /** 换主钱包（会话值随 props 走）后重渲。 */
    switchAccount: (next: Address) => {
      current = next;
      view.rerender(ui);
      act(() => {
        perps.sdk.push(
          "allDexsClearinghouseState",
          { user: next },
          { user: next, clearinghouseStates: [["", emptyClearinghouseState()]] },
        );
      });
    },
  };
}

/** 等账户模式落定（摘要卡离开「Loading account mode…」）。 */
async function modeSettled(): Promise<void> {
  await waitFor(() => expect(screen.queryByText("Loading account mode…")).toBeNull());
}

afterEach(() => {
  cleanup();
});

function rowLabels(): ReadonlyArray<string> {
  return within(screen.getByTestId("trade-account-summary"))
    .getAllByTestId("trade-account-summary-row")
    .map((row) => row.firstElementChild?.textContent ?? "");
}

describe("AccountSummaryView", () => {
  it("Unified 显示正确字段顺序、格式、风险语义与图标", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "unified",
      unifiedAccountRatio: new BigNumber("0.8"),
      unifiedAccountRiskLevel: "normal",
      portfolioValueUsdc: new BigNumber("1234.5"),
      unrealizedPnlUsdc: undefined,
      perpsMaintenanceMarginUsdc: new BigNumber("6.498"),
      unifiedAccountLeverage: new BigNumber("1.234"),
    });

    render(<SummaryCard />);

    expect(screen.queryByRole("heading", { name: "Unified Account Summary" })).toBeNull();
    expect(rowLabels()).toEqual([
      "Unified Account Ratio",
      "Portfolio Value",
      "Unrealized PNL",
      "Perps Maintenance Margin",
      "Unified Account Leverage",
    ]);
    expect(screen.getByText("$1,234.50")).toBeTruthy();
    expect(screen.getByText("80.00%")).toBeTruthy();
    expect(screen.getByText("Normal risk")).toBeTruthy();
    expect(screen.getByText("$6.50")).toBeTruthy();
    expect(screen.getByText("1.23x")).toBeTruthy();
    expect(screen.getByTestId("account-ratio-risk-icon")).toBeTruthy();
  });

  it("Unified ratio 大于 80% 渲染高风险语义，恰好 80% 仍为正常风险", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "unified",
      unifiedAccountRatio: new BigNumber("0.8001"),
      unifiedAccountRiskLevel: "high",
      portfolioValueUsdc: new BigNumber("1"),
      unrealizedPnlUsdc: new BigNumber("0"),
      perpsMaintenanceMarginUsdc: new BigNumber("1"),
      unifiedAccountLeverage: new BigNumber("1"),
    });

    render(<SummaryCard />);

    expect(screen.getByText("80.01%")).toBeTruthy();
    expect(screen.getByText("High risk")).toBeTruthy();
  });

  it("Unified 不可用风险值显示 --", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "unified",
      unifiedAccountRatio: undefined,
      unifiedAccountRiskLevel: undefined,
      portfolioValueUsdc: undefined,
      unrealizedPnlUsdc: undefined,
      perpsMaintenanceMarginUsdc: undefined,
      unifiedAccountLeverage: undefined,
    });

    render(<SummaryCard />);

    expect(screen.getAllByText("--")).toHaveLength(5);
  });

  it("Unified 三个解释性标签可聚焦并展示精确 tooltip", async () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "unified",
      unifiedAccountRatio: new BigNumber("0.2"),
      unifiedAccountRiskLevel: "normal",
      portfolioValueUsdc: new BigNumber("10"),
      unrealizedPnlUsdc: new BigNumber("1"),
      perpsMaintenanceMarginUsdc: new BigNumber("2"),
      unifiedAccountLeverage: new BigNumber("3"),
    });
    render(<SummaryCard />);

    const tooltips = [
      [
        "Unified Account Ratio",
        "Represents the risk of portfolio liquidation. When the value is greater than 95%, your portfolio may be liquidated.",
      ],
      [
        "Perps Maintenance Margin",
        "The minimum portfolio value required to keep your cross positions open",
      ],
      [
        "Unified Account Leverage",
        "Unified Account Leverage = Total Cross Positions Value / Total Collateral Balance.",
      ],
    ] as const;

    for (const [label, content] of tooltips) {
      const trigger = screen.getByRole("button", { name: label });
      fireEvent.focus(trigger);
      expect((await screen.findAllByText(content)).length).toBeGreaterThan(0);
      fireEvent.blur(trigger);
    }
  });

  it("Portfolio Margin 显示模式专属标题与字段顺序", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "portfolioMargin",
      portfolioMarginRatio: undefined,
      portfolioMarginRiskLevel: undefined,
      portfolioValueUsdc: new BigNumber("5"),
      unrealizedPnlUsdc: undefined,
      borrowCapUsed: undefined,
      perpsMaintenanceMarginUsdc: undefined,
      portfolioAccountLeverage: undefined,
    });

    render(<SummaryCard />);

    expect(screen.queryByRole("heading", { name: "Portfolio Margin Summary" })).toBeNull();
    expect(rowLabels()).toEqual([
      "Portfolio Margin Ratio",
      "Portfolio Value",
      "Unrealized PNL",
      "Borrow Cap Used",
      "Perps Maintenance Margin",
      "Portfolio Account Leverage",
    ]);
  });

  it("Portfolio Margin 按两位格式展示风险值，只有 Ratio 使用阈值色与风险图标", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "portfolioMargin",
      portfolioMarginRatio: new BigNumber("0.8001"),
      portfolioMarginRiskLevel: "high",
      portfolioValueUsdc: new BigNumber("250"),
      unrealizedPnlUsdc: new BigNumber("1"),
      borrowCapUsed: new BigNumber("1"),
      perpsMaintenanceMarginUsdc: new BigNumber("5"),
      portfolioAccountLeverage: new BigNumber("1.891602"),
    });

    render(<SummaryCard />);

    const ratio = screen.getByText("80.01%");
    const borrowCap = screen.getByText("100.00%");
    const leverage = screen.getByText("1.89x");
    expect(ratio.classList.contains("text-short")).toBe(true);
    expect(borrowCap.classList.contains("text-short")).toBe(false);
    expect(borrowCap.classList.contains("text-long")).toBe(false);
    expect(leverage.classList.contains("text-short")).toBe(false);
    expect(leverage.classList.contains("text-long")).toBe(false);
    expect(screen.getAllByTestId("account-ratio-risk-icon")).toHaveLength(1);
    expect(screen.getByText("High risk")).toBeTruthy();
  });

  it("Portfolio Margin 解释性标签可聚焦并展示精确官方 tooltip", async () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "portfolioMargin",
      portfolioMarginRatio: new BigNumber("0.2"),
      portfolioMarginRiskLevel: "normal",
      portfolioValueUsdc: new BigNumber("10"),
      unrealizedPnlUsdc: new BigNumber("1"),
      borrowCapUsed: new BigNumber("0.5"),
      perpsMaintenanceMarginUsdc: new BigNumber("2"),
      portfolioAccountLeverage: new BigNumber("3"),
    });
    render(<SummaryCard />);

    const tooltips = [
      [
        "Portfolio Margin Ratio",
        "Represents the risk of portfolio liquidation. When the value is greater than 95%, your portfolio may be liquidated.",
      ],
      [
        "Borrow Cap Used",
        "When this value is 100%, further collateral will not contribute to portfolio margin",
      ],
      [
        "Perps Maintenance Margin",
        "The minimum portfolio value required to keep your cross positions open",
      ],
      [
        "Portfolio Account Leverage",
        "Portfolio Account Leverage = Total Cross Positions Value / LTV-adjusted Portfolio Value.",
      ],
    ] as const;

    for (const [label, content] of tooltips) {
      const trigger = screen.getByRole("button", { name: label });
      fireEvent.focus(trigger);
      expect((await screen.findAllByText(content)).length).toBeGreaterThan(0);
      fireEvent.blur(trigger);
    }
  });

  it("Manual 把 Account Equity 与 Perps Overview 分区并保持字段顺序", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "manual",
      spotEquityUsdc: new BigNumber("12"),
      perpsEquityUsdc: undefined,
      perpsBalanceUsdc: undefined,
      unrealizedPnlUsdc: undefined,
      crossMarginRatio: undefined,
      maintenanceMarginUsdc: undefined,
      crossAccountLeverage: undefined,
      crossMarginRiskLevel: undefined,
    });

    render(<SummaryCard />);

    expect(screen.getByRole("heading", { name: "Account Equity" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Perps Overview" })).toBeTruthy();
    expect(rowLabels()).toEqual([
      "Spot",
      "Perps",
      "Balance",
      "Unrealized PNL",
      "Cross Margin Ratio",
      "Maintenance Margin",
      "Cross Account Leverage",
    ]);
  });

  it("Manual 按两位格式展示完整外部契约", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "manual",
      spotEquityUsdc: new BigNumber("12"),
      perpsEquityUsdc: new BigNumber("150.2"),
      perpsBalanceUsdc: new BigNumber("146.203"),
      unrealizedPnlUsdc: new BigNumber("3.997"),
      crossMarginRatio: new BigNumber("0.048149383128"),
      crossMarginRiskLevel: "normal",
      maintenanceMarginUsdc: new BigNumber("6.498"),
      crossAccountLeverage: new BigNumber("0.777777777778"),
    });

    render(<SummaryCard />);

    expect(screen.getByText("$12.00")).toBeTruthy();
    expect(screen.getByText("$150.20")).toBeTruthy();
    expect(screen.getByText("$146.20")).toBeTruthy();
    expect(screen.getByText("$4.00")).toBeTruthy();
    expect(screen.getByText("4.81%")).toBeTruthy();
    expect(screen.getByText("$6.50")).toBeTruthy();
    expect(screen.getByText("0.78x")).toBeTruthy();
  });

  it.each([
    ["0.8", "80.00%", "normal", "text-long"],
    ["0.8001", "80.01%", "high", "text-short"],
  ] as const)(
    "Manual ratio %s 使用 %s 风险色且不显示图标",
    (ratio, displayed, riskLevel, colorClass) => {
      accountModeSummaryMock.mockReturnValue({
        kind: "manual",
        spotEquityUsdc: undefined,
        perpsEquityUsdc: undefined,
        perpsBalanceUsdc: undefined,
        unrealizedPnlUsdc: undefined,
        crossMarginRatio: new BigNumber(ratio),
        crossMarginRiskLevel: riskLevel,
        maintenanceMarginUsdc: undefined,
        crossAccountLeverage: undefined,
      });

      render(<SummaryCard />);

      expect(screen.getByText(displayed).classList.contains(colorClass)).toBe(true);
      expect(screen.queryByTestId("account-ratio-risk-icon")).toBeNull();
    },
  );

  it("Master Wallet 变化时不把旧账户数值方向带进新 snapshot", async () => {
    // Unified：Portfolio Value 取 spot 估值；两个主钱包各一份 spot USDC。
    const view = renderView(<AccountSummaryView onDeposit={vi.fn()} onWithdraw={vi.fn()} />, {
      mode: "unifiedAccount",
      spotUsdc: { [MASTER]: "100", [NEXT_MASTER]: "500" },
    });
    await view.outcomeMarketDataArrives();
    expect(await screen.findByText("$100.00")).toBeTruthy();

    view.switchAccount(NEXT_MASTER);

    expect((await screen.findByText("$500.00")).className).not.toContain("account-value-");
    expect(screen.queryByText("$100.00")).toBeNull();
  });

  it.each([
    ["positive", "1.23", "$1.23", "text-long"],
    ["negative", "-1.23", "-$1.23", "text-short"],
    ["near-zero", "-0.004", "$0.00", undefined],
  ] as const)("%s PNL 使用方向色，近零保持中性", (_case, pnl, text, colorClass) => {
    accountModeSummaryMock.mockReturnValue({
      kind: "manual",
      spotEquityUsdc: new BigNumber("12"),
      perpsEquityUsdc: new BigNumber("10"),
      perpsBalanceUsdc: new BigNumber("8"),
      unrealizedPnlUsdc: new BigNumber(pnl),
      crossMarginRatio: new BigNumber("0.1"),
      maintenanceMarginUsdc: new BigNumber("1"),
      crossAccountLeverage: new BigNumber("0.5"),
      crossMarginRiskLevel: "normal",
    });

    render(<SummaryCard />);

    const pnlValue = screen.getByText(text);
    expect(pnlValue.classList.contains("text-long")).toBe(colorClass === "text-long");
    expect(pnlValue.classList.contains("text-short")).toBe(colorClass === "text-short");
  });

  it.each([
    ["loading", "Loading account mode…"],
    ["unavailable", "Account summary unavailable"],
  ] as const)("%s 使用中性状态，不猜测 Unified", (kind, message) => {
    accountModeSummaryMock.mockReturnValue({ kind });

    render(<SummaryCard />);

    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText("Unified Account Ratio")).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("模式切换在同一 commit 移除旧标题、字段和值", () => {
    accountModeSummaryMock.mockReturnValue({
      kind: "unified",
      unifiedAccountRatio: new BigNumber("0.2"),
      unifiedAccountRiskLevel: "normal",
      portfolioValueUsdc: new BigNumber("10"),
      unrealizedPnlUsdc: new BigNumber("1"),
      perpsMaintenanceMarginUsdc: new BigNumber("2"),
      unifiedAccountLeverage: new BigNumber("3"),
    });
    const { rerender } = render(<SummaryCard />);

    accountModeSummaryMock.mockReturnValue({ kind: "loading" });
    rerenderSummaryCard(rerender);
    expect(screen.queryByText("Unified Account Ratio")).toBeNull();
    expect(screen.queryByText("$10.00")).toBeNull();

    accountModeSummaryMock.mockReturnValue({
      kind: "portfolioMargin",
      portfolioMarginRatio: new BigNumber("0.3"),
      portfolioMarginRiskLevel: "normal",
      portfolioValueUsdc: new BigNumber("20"),
      unrealizedPnlUsdc: new BigNumber("2"),
      borrowCapUsed: new BigNumber("0.4"),
      perpsMaintenanceMarginUsdc: new BigNumber("3"),
      portfolioAccountLeverage: new BigNumber("4"),
    });
    rerenderSummaryCard(rerender);
    expect(screen.getByText("Portfolio Margin Ratio")).toBeTruthy();
    expect(screen.queryByText("Unified Account Ratio")).toBeNull();
    expect(screen.queryByText("$10.00")).toBeNull();
  });

  it("把操作区收进摘要卡，并继续调用既有 Deposit/Withdraw 回调", () => {
    // 未连接 ⇒ 摘要不可用（真投影）。
    const onDeposit = vi.fn();
    const onWithdraw = vi.fn();
    renderView(<AccountSummaryView onDeposit={onDeposit} onWithdraw={onWithdraw} />, {
      account: null,
    });

    const panel = screen.getByTestId("trade-account-panel");
    const panelScope = within(panel);
    const summary = screen.getByTestId("trade-account-summary");
    const summaryScope = within(summary);
    expect(screen.getByRole("region", { name: "Account" })).toBe(panel);
    expect(panelScope.getByRole("button", { name: "Deposit" })).toBeTruthy();
    expect(panelScope.getByRole("button", { name: "Withdraw" })).toBeTruthy();
    expect(summaryScope.getByText("Account summary unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(onDeposit).toHaveBeenCalledTimes(1);
    expect(onWithdraw).toHaveBeenCalledTimes(1);
  });

  it.each(["unifiedAccount", "portfolioMargin"] as const)(
    "账户模式 %s 时隐藏 Perps ⇄ Spot（Unified / PM，不看 onInternalTransfer 是否传入）",
    async (mode) => {
      renderView(
        <AccountSummaryView
          onDeposit={vi.fn()}
          onInternalTransfer={vi.fn()}
          onWithdraw={vi.fn()}
        />,
        { mode },
      );
      await modeSettled();

      expect(screen.queryByTestId("trade-account-internal-transfer")).toBeNull();
    },
  );

  it("已连接但模式未到（首帧）时隐藏，避免 Unified 用户看到按钮闪一下", () => {
    renderView(
      <AccountSummaryView onDeposit={vi.fn()} onInternalTransfer={vi.fn()} onWithdraw={vi.fn()} />,
    );

    expect(screen.getByText("Loading account mode…")).toBeTruthy();
    expect(screen.queryByTestId("trade-account-internal-transfer")).toBeNull();
  });

  it.each(["default", "disabled", "dexAbstraction"] as const)(
    "Manual 账户模式 %s 时显示 Perps ⇄ Spot（与 perps/spot 页同一判据）",
    async (mode) => {
      const onInternalTransfer = vi.fn();
      renderView(
        <AccountSummaryView
          onDeposit={vi.fn()}
          onInternalTransfer={onInternalTransfer}
          onWithdraw={vi.fn()}
        />,
        { mode },
      );

      fireEvent.click(await screen.findByTestId("trade-account-internal-transfer"));
      const actions = screen.getByTestId("trade-account-actions");
      expect(
        within(actions)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Deposit", "Perps ⇄ Spot", "Withdraw"]);
      expect(onInternalTransfer).toHaveBeenCalledTimes(1);
    },
  );

  it("不传 onInternalTransfer 时即使 Manual 账户也不显示（outcome 等场景）", async () => {
    renderView(<AccountSummaryView onDeposit={vi.fn()} onWithdraw={vi.fn()} />, {
      mode: "disabled",
    });
    await modeSettled();

    expect(screen.queryByTestId("trade-account-internal-transfer")).toBeNull();
  });
});
