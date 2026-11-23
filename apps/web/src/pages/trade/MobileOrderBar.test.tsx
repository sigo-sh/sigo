// @vitest-environment jsdom
/**
 * MobileOrderBar × 下架市场（SIGLA-863）：Buy/Sell 下单入口换成单颗 Account，
 * drawer 只留账户摘要——compact 布局里账户摘要只有这一个入口。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { MobileOrderBar } from "./MobileOrderBar";

// 方向预选走真 presetOrderSide（只写进程级下单票 store，无需 runtime）。
vi.mock("./market-data/AccountSummaryView", () => ({
  AccountSummaryView: () => <span data-testid="account-summary" />,
}));
vi.mock("./order-form/PerpsOrderForm", () => ({
  PerpsOrderForm: () => <span data-testid="perps-order-form" />,
}));

afterEach(cleanup);

describe("MobileOrderBar", () => {
  it("可交易市场：Buy / Sell 两颗下单入口", () => {
    render(
      <MobileOrderBar onDeposit={vi.fn()} onInternalTransfer={vi.fn()} onWithdraw={vi.fn()} />,
    );

    expect(screen.getByTestId("mobile-open-buy")).toBeTruthy();
    expect(screen.getByTestId("mobile-open-sell")).toBeTruthy();
    expect(screen.queryByTestId("mobile-open-account")).toBeNull();
  });

  it("下架市场：无下单入口，Account 打开只含账户摘要的 drawer", () => {
    render(
      <MobileOrderBar
        tradable={false}
        onDeposit={vi.fn()}
        onInternalTransfer={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("mobile-open-buy")).toBeNull();
    expect(screen.queryByTestId("mobile-open-sell")).toBeNull();

    fireEvent.click(screen.getByTestId("mobile-open-account"));

    expect(screen.getByTestId("account-summary")).toBeTruthy();
    expect(screen.queryByTestId("perps-order-form")).toBeNull();
  });
});
