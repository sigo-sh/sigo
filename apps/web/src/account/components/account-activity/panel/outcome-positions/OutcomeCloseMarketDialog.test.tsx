// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { OutcomeBalance, projectOutcomePositions } from "@sigla/outcome/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeCloseMarketDialog } from "./OutcomeCloseMarketDialog";

const standalone = {
  identity: { kind: "standalone" as const, outcomeId: 7177 },
  outcomeId: 7177,
  name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  category: "crypto" as const,
  subCategory: undefined,
  icon: undefined,
  settlementDetails: {
    kind: "unavailable" as const,
    title: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  },
  searchKeywords: [],
  openInterest: undefined,
  firstYesCoin: "#71770",
  slots: [
    {
      outcomeId: 7177,
      name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
      yesCoin: "#71770",
      yesChance: undefined,
      noChance: undefined,
      volume24h: undefined,
      noVolume24h: undefined,
      yesMarkPx: "0.12",
      noMarkPx: "0.88",
      yesOrderMidPx: "0.12",
      noOrderMidPx: "0.88",
      quoteToken: "USDC",
      sides: [
        { binarySide: 0 as const, side: "yes" as const, token: 71770, label: "Yes" },
        { binarySide: 1 as const, side: "no" as const, token: 71771, label: "No" },
      ],
    },
  ],
};

function closableRow() {
  const rows = projectOutcomePositions(
    [
      new OutcomeBalance({
        coin: "+71770",
        token: 71770,
        total: "20",
        hold: "2",
        entryNotional: "8",
      }),
    ],
    [standalone],
  );
  return rows[0]!;
}

afterEach(cleanup);

describe("OutcomeCloseMarketDialog", () => {
  it("row 为 null（无确认中的行）：只渲染标题，不渲染确认文案", () => {
    render(
      <OutcomeCloseMarketDialog
        open={false}
        row={null}
        isPending={false}
        state="idle"
        onVerified={vi.fn()}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.queryByText("Confirm Market Close")).toBeNull();
  });

  it("带行打开：标题 + 文案带该行可用份额 / side / 市场名；点确认调用 onConfirm", () => {
    const onConfirm = vi.fn();
    const row = closableRow();
    render(
      <OutcomeCloseMarketDialog
        open={true}
        row={row}
        isPending={false}
        state="idle"
        onVerified={vi.fn()}
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Confirm Market Close")).toBeTruthy();
    // availableSize = 20 − 2 = 18；sideLabel "Yes"；marketLabel 取一等市场名。
    expect(
      screen.getByText("Sell 18 Yes of BTC touches 77,500 by Nov 1 at 8:00 AM at market price?"),
    ).toBeTruthy();

    fireEvent.click(screen.getByTestId("outcome-close-market-confirm"));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("点 Cancel 调用 onOpenChange(false)，不调用 onConfirm", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <OutcomeCloseMarketDialog
        open={true}
        row={closableRow()}
        isPending={false}
        state="idle"
        onVerified={vi.fn()}
        onConfirm={onConfirm}
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("isPending：确认按钮进入 loading", () => {
    render(
      <OutcomeCloseMarketDialog
        open={true}
        row={closableRow()}
        isPending={true}
        state="idle"
        onVerified={vi.fn()}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect((screen.getByTestId("outcome-close-market-confirm") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
