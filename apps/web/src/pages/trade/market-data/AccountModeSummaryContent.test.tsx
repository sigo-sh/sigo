// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import type { AccountModeSummary } from "@sigla/portfolio";
import { BALANCE_MASK } from "@sigla/trade-settings";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountModeSummaryContent } from "./AccountModeSummaryContent";

function renderContent(summary: AccountModeSummary, hideBalances = false) {
  return render(
    <TooltipProvider>
      <AccountModeSummaryContent summary={summary} hideBalances={hideBalances} />
    </TooltipProvider>,
  );
}

function rerenderContent(
  rerender: ReturnType<typeof render>["rerender"],
  summary: AccountModeSummary,
  hideBalances = false,
) {
  rerender(
    <TooltipProvider>
      <AccountModeSummaryContent summary={summary} hideBalances={hideBalances} />
    </TooltipProvider>,
  );
}

afterEach(cleanup);

describe("AccountModeSummaryContent", () => {
  it("Portfolio Value 对实际升降闪语义色，等值重渲染不中断", () => {
    const summary = {
      kind: "unified" as const,
      unifiedAccountRatio: undefined,
      unifiedAccountRiskLevel: undefined,
      portfolioValueUsdc: new BigNumber("100"),
      unrealizedPnlUsdc: undefined,
      perpsMaintenanceMarginUsdc: undefined,
      unifiedAccountLeverage: undefined,
    };
    const { rerender } = renderContent(summary);

    rerenderContent(rerender, { ...summary, portfolioValueUsdc: new BigNumber("110") });
    const increased = screen.getByText("$110.00");
    expect(increased.classList.contains("account-value-increase-flash")).toBe(true);

    rerenderContent(rerender, { ...summary, portfolioValueUsdc: new BigNumber("110") });
    expect(screen.getByText("$110.00").classList.contains("account-value-increase-flash")).toBe(
      true,
    );

    rerenderContent(rerender, { ...summary, portfolioValueUsdc: new BigNumber("90") });
    expect(screen.getByText("$90.00").classList.contains("account-value-decrease-flash")).toBe(
      true,
    );
  });

  it("Manual 只让 Spot 与 Perps 变化闪色，Balance 保持中性", () => {
    const summary = {
      kind: "manual" as const,
      spotEquityUsdc: new BigNumber("12"),
      perpsEquityUsdc: new BigNumber("10"),
      perpsBalanceUsdc: new BigNumber("8"),
      unrealizedPnlUsdc: new BigNumber("1"),
      crossMarginRatio: new BigNumber("0.1"),
      crossMarginRiskLevel: "normal" as const,
      maintenanceMarginUsdc: new BigNumber("1"),
      crossAccountLeverage: new BigNumber("0.5"),
    };
    const { rerender } = renderContent(summary);

    rerenderContent(rerender, {
      ...summary,
      spotEquityUsdc: new BigNumber("13"),
      perpsEquityUsdc: new BigNumber("9"),
      perpsBalanceUsdc: new BigNumber("9"),
    });

    expect(screen.getByText("$13.00").classList.contains("account-value-increase-flash")).toBe(
      true,
    );
    expect(
      screen.getAllByText("$9.00")[0]?.classList.contains("account-value-decrease-flash"),
    ).toBe(true);
    expect(screen.getAllByText("$9.00")[1]?.className).not.toContain("account-value-");
  });

  it.each([
    [
      "Unified",
      {
        kind: "unified" as const,
        unifiedAccountRatio: new BigNumber("0.1"),
        unifiedAccountRiskLevel: "normal" as const,
        portfolioValueUsdc: new BigNumber("12"),
        unrealizedPnlUsdc: new BigNumber("1.23"),
        perpsMaintenanceMarginUsdc: new BigNumber("1"),
        unifiedAccountLeverage: new BigNumber("0.5"),
      },
      "10.00%",
      3,
    ],
    [
      "Portfolio Margin",
      {
        kind: "portfolioMargin" as const,
        portfolioMarginRatio: new BigNumber("0.1"),
        portfolioMarginRiskLevel: "normal" as const,
        portfolioValueUsdc: new BigNumber("12"),
        unrealizedPnlUsdc: new BigNumber("1.23"),
        borrowCapUsed: new BigNumber("0.5"),
        perpsMaintenanceMarginUsdc: new BigNumber("1"),
        portfolioAccountLeverage: new BigNumber("0.5"),
      },
      "50.00%",
      3,
    ],
    [
      "Manual",
      {
        kind: "manual" as const,
        spotEquityUsdc: new BigNumber("12"),
        perpsEquityUsdc: new BigNumber("10"),
        perpsBalanceUsdc: new BigNumber("8"),
        unrealizedPnlUsdc: new BigNumber("1.23"),
        crossMarginRatio: new BigNumber("0.1"),
        crossMarginRiskLevel: "normal" as const,
        maintenanceMarginUsdc: new BigNumber("1"),
        crossAccountLeverage: new BigNumber("0.5"),
      },
      "10.00%",
      5,
    ],
  ] as const)(
    "%s 隐私模式遮罩全部金额列（含 Portfolio/Equity/Balance/Margin）且不泄露方向色，比率/杠杆列不遮",
    (_mode, summary, visibleValue, maskedCount) => {
      renderContent(summary, true);

      const maskedCells = screen.getAllByText(BALANCE_MASK);
      expect(maskedCells).toHaveLength(maskedCount);
      for (const cell of maskedCells) {
        expect(cell.classList.contains("text-long")).toBe(false);
        expect(cell.classList.contains("text-short")).toBe(false);
      }
      expect(screen.getByText(visibleValue)).toBeTruthy();
    },
  );

  it("tooltip 的 pointer trigger、内容与辅助技术关系完整", async () => {
    renderContent({
      kind: "unified",
      unifiedAccountRatio: new BigNumber("0.2"),
      unifiedAccountRiskLevel: "normal",
      portfolioValueUsdc: new BigNumber("10"),
      unrealizedPnlUsdc: new BigNumber("1"),
      perpsMaintenanceMarginUsdc: new BigNumber("2"),
      unifiedAccountLeverage: new BigNumber("3"),
    });

    const trigger = screen.getByRole("button", { name: "Unified Account Ratio" });
    fireEvent.pointerMove(trigger);
    fireEvent.pointerEnter(trigger);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("Represents the risk of portfolio liquidation");
    expect(trigger.getAttribute("aria-describedby")).toBe(tooltip.id);
  });

  it("Manual 解释性标签可聚焦并展示父规格约定的 tooltip", async () => {
    renderContent({
      kind: "manual",
      spotEquityUsdc: new BigNumber("12"),
      perpsEquityUsdc: new BigNumber("10"),
      perpsBalanceUsdc: new BigNumber("8"),
      unrealizedPnlUsdc: new BigNumber("1"),
      crossMarginRatio: new BigNumber("0.1"),
      crossMarginRiskLevel: "normal",
      maintenanceMarginUsdc: new BigNumber("1"),
      crossAccountLeverage: new BigNumber("0.5"),
    });

    const tooltips = [
      [
        "Perps",
        "Balance + Unrealized PNL (approximate account value if all positions were closed)",
      ],
      ["Balance", "Total Net Transfers + Total Realized Profit + Total Net Funding Fees"],
      [
        "Cross Margin Ratio",
        "Maintenance Margin / Portfolio Value. Your cross positions will be liquidated if Margin Ratio reaches 100%.",
      ],
      [
        "Maintenance Margin",
        "The minimum portfolio value required to keep your cross positions open",
      ],
      [
        "Cross Account Leverage",
        "Cross Account Leverage = Total Cross Positions Value / Cross Account Value.",
      ],
    ] as const;

    for (const [label, content] of tooltips) {
      const trigger = screen.getByRole("button", { name: label });
      fireEvent.focus(trigger);
      expect((await screen.findAllByText(content)).length).toBeGreaterThan(0);
      fireEvent.blur(trigger);
    }
  });
});
