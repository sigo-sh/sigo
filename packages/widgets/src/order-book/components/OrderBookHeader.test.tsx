// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import type { MarketConfig, OrderBookGroupingControl } from "../types";
import { OrderBookHeader } from "./OrderBookHeader";

const market: MarketConfig = {
  baseCoin: "ETH",
  quoteCoin: "USDC",
  formatOfficialPrice: (value) => value,
  formatSize: (value) => value,
  formatOrderBookQuoteValue: (value: BigNumber) => value.toFixed(),
};

function renderHeader(grouping: OrderBookGroupingControl, selectedMarket = market) {
  const i18n = setupI18n({ locale: "en", messages: { en: {} } });
  return render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <OrderBookHeader
          market={selectedMarket}
          grouping={grouping}
          sizeUnit="base"
          onSizeUnitChange={vi.fn()}
        />
      </TooltipProvider>
    </I18nProvider>,
  );
}

describe("OrderBookHeader grouping control", () => {
  it("does not render the obsolete order-book view-mode selector", () => {
    renderHeader({ options: [], selectedOptionId: undefined, disabled: true, onSelect: vi.fn() });

    expect(screen.queryByTestId("view-mode-all")).toBeNull();
    expect(screen.queryByTestId("view-mode-buy")).toBeNull();
    expect(screen.queryByTestId("view-mode-sell")).toBeNull();
    expect(screen.getByTestId("grouping-select")).toBeTruthy();
    expect(screen.getByTestId("unit-select")).toBeTruthy();
  });

  it("shows — and disables selection while unready", () => {
    renderHeader({ options: [], selectedOptionId: undefined, disabled: true, onSelect: vi.fn() });
    const trigger = screen.getByTestId("grouping-select");
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    expect(trigger.textContent).toContain("—");
  });

  it("renders the label for an opaque selected option", () => {
    renderHeader({
      options: [{ id: "opaque-1", label: "0.1" }],
      selectedOptionId: "opaque-1",
      disabled: false,
      onSelect: vi.fn(),
    });
    expect(screen.getByTestId("grouping-select").textContent).toContain("0.1");
  });

  it("submits the opaque grouping ID when selecting the formatted 1,000 label", () => {
    const onSelect = vi.fn();
    renderHeader({
      options: [
        { id: "sig:3", label: "100" },
        { id: "sig:2", label: "1,000" },
      ],
      selectedOptionId: undefined,
      disabled: false,
      onSelect,
    });

    fireEvent.keyDown(screen.getByTestId("grouping-select"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "1,000" }));

    expect(onSelect).toHaveBeenCalledWith("sig:2");
  });

  it("disables the full-only fallback while retaining its actual step label", () => {
    const onSelect = vi.fn();
    renderHeader({
      options: [{ id: "full", label: "0.1" }],
      selectedOptionId: "full",
      disabled: false,
      onSelect,
    });
    const trigger = screen.getByTestId("grouping-select");
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    expect(trigger.textContent).toContain("0.1");
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.queryByRole("option")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("OrderBookHeader size unit control", () => {
  it("keeps base selected by default and presents quote before base", () => {
    renderHeader({ options: [], selectedOptionId: undefined, disabled: true, onSelect: vi.fn() });

    const trigger = screen.getByTestId("unit-select");
    expect(trigger.textContent).toContain("ETH");
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["USDC", "ETH"]);
  });

  it("HIP-3 抵押币符号解析不到（supportsQuoteUnit=false）→ 隐藏单位选择器、只显示 base 币", () => {
    renderHeader(
      { options: [], selectedOptionId: undefined, disabled: true, onSelect: vi.fn() },
      { ...market, quoteCoin: "", supportsQuoteUnit: false },
    );

    expect(screen.queryByTestId("unit-select")).toBeNull();
    expect(screen.getByTestId("unit-base-only").textContent).toBe("ETH");
  });
});

describe("OrderBookHeader column labels", () => {
  const grouping: OrderBookGroupingControl = {
    options: [],
    selectedOptionId: undefined,
    disabled: true,
    onSelect: vi.fn(),
  };

  it("renders the Price label without a quote unit", () => {
    renderHeader(grouping);

    expect(screen.getByText("Price")).toBeTruthy();
    expect(screen.queryByText("Price (USDC)")).toBeNull();
  });

  it("preserves the market ticker casing in Size and Total labels", () => {
    renderHeader(grouping, { ...market, baseCoin: "kPEPE" });

    expect(screen.getByText("Size (kPEPE)")).toBeTruthy();
    expect(screen.getByText("Total (kPEPE)")).toBeTruthy();
  });

  it("baseUnitLabel 在 base 口径下直接作数量列表头、累计列只印 Total", () => {
    renderHeader(grouping, { ...market, baseCoin: "BTC Up", baseUnitLabel: "Shares" });

    // 单位下拉的选中值 + 数量列表头
    expect(screen.getAllByText("Shares")).toHaveLength(2);
    expect(screen.getByText("Total")).toBeTruthy();
    expect(screen.queryByText("Size (BTC Up)")).toBeNull();
  });
});
