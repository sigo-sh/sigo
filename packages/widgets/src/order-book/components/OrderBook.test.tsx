// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import type { L2Level, MarketConfig } from "../types";
import { OrderBook } from "./OrderBook";

const market: MarketConfig = {
  baseCoin: "HYPE",
  quoteCoin: "USDC",
  formatOfficialPrice: (value) => value,
  formatSize: (value) => value,
  formatOrderBookQuoteValue: (value: BigNumber) => value.toFixed(),
};
const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function createLevels(side: "ask" | "bid", count: number) {
  return Array.from({ length: count }, (_, index) => ({
    px:
      side === "ask"
        ? new BigNumber("101").plus(index).toFixed()
        : new BigNumber("100").minus(index).toFixed(),
    sz: index === count - 1 ? "1000" : "1",
  }));
}

function renderOrderBook(
  asks: ReadonlyArray<L2Level> = createLevels("ask", 12),
  bids: ReadonlyArray<L2Level> = createLevels("bid", 12),
  sizeUnit: "base" | "quote" = "base",
  onSizeUnitChange = vi.fn(),
  options: {
    readonly referenceMid?: string | null;
    readonly market?: MarketConfig;
    readonly variant?: "stack" | "sideBySide";
    readonly animateLevelChanges?: boolean;
  } = {},
) {
  return render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <OrderBook
          spreadMetrics={{ spread: null, spreadPct: null }}
          asks={asks}
          bids={bids}
          market={options.market ?? market}
          referenceMid={options.referenceMid}
          variant={options.variant}
          animateLevelChanges={options.animateLevelChanges}
          grouping={{
            options: [{ id: "sig:5", label: "0.001" }],
            selectedOptionId: "sig:5",
            disabled: false,
            onSelect: vi.fn(),
          }}
          sizeUnit={sizeUnit}
          onSizeUnitChange={onSizeUnitChange}
        />
      </TooltipProvider>
    </I18nProvider>,
  );
}

describe("OrderBook", () => {
  it("并排盘口为只读 Total / Price / Price / Total，每侧固定 15 档且最优价在首行", () => {
    renderOrderBook(createLevels("ask", 20), createLevels("bid", 20), "base", vi.fn(), {
      variant: "sideBySide",
    });

    const header = screen.getByTestId("order-book-header");
    expect(Array.from(header.lastElementChild?.children ?? [], (cell) => cell.textContent)).toEqual(
      ["Total (HYPE)", "Price", "Price", "Total (HYPE)"],
    );
    const [bidList, askList] = screen.getAllByTestId("order-book-list");
    expect(screen.getByRole("group", { name: "Buy" })).toBe(bidList);
    expect(screen.getByRole("group", { name: "Sell" })).toBe(askList);
    expect(bidList?.getAttribute("data-side")).toBe("bid");
    expect(askList?.getAttribute("data-side")).toBe("ask");
    expect(within(bidList as HTMLElement).getAllByTestId("order-book-row")).toHaveLength(15);
    expect(within(askList as HTMLElement).getAllByTestId("order-book-row")).toHaveLength(15);
    expect(within(bidList as HTMLElement).getAllByTestId("order-book-price")[0]?.textContent).toBe(
      "100",
    );
    expect(within(askList as HTMLElement).getAllByTestId("order-book-price")[0]?.textContent).toBe(
      "101",
    );
    expect(screen.queryByTestId("order-book-price-bar")).toBeNull();
    expect(screen.queryByTestId("order-book-size")).toBeNull();
    expect(screen.getByTestId("order-book-rows").querySelector("button")).toBeNull();
  });

  it("并排盘口复用累计量归一，深度条从中线向外，数据不足时留白在尾部", () => {
    renderOrderBook(
      [{ px: "101", sz: "20" }],
      [
        { px: "100", sz: "10" },
        { px: "90", sz: "1" },
      ],
      "base",
      vi.fn(),
      { variant: "sideBySide" },
    );
    const [bidList, askList] = screen.getAllByTestId("order-book-list");
    const bidRows = within(bidList as HTMLElement).getAllByTestId("order-book-row");
    const askRows = within(askList as HTMLElement).getAllByTestId("order-book-row");
    const bidBar = bidRows[1]?.querySelector<HTMLElement>("[data-depth-ratio]");
    const askBar = askRows[0]?.querySelector<HTMLElement>("[data-depth-ratio]");
    expect(bidBar?.style.width).toBe("55%");
    expect(bidBar?.classList.contains("right-0")).toBe(true);
    expect(askBar?.style.width).toBe("100%");
    expect(askBar?.classList.contains("left-0")).toBe(true);
    expect(bidRows[14]?.getAttribute("data-empty")).toBe("true");
    expect(askRows[0]?.getAttribute("data-empty")).toBeNull();
    expect(askRows[14]?.getAttribute("data-empty")).toBe("true");
    fireEvent.mouseEnter(bidRows[0] as HTMLElement);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.queryByTestId("order-book-hover-overlay")).toBeNull();
  });

  it("并排 quote Total 为逐档名义价值累计，表头同单位切换且 grouping 保持受控", () => {
    renderOrderBook(
      [{ px: "101", sz: "20" }],
      [
        { px: "100", sz: "10" },
        { px: "90", sz: "1" },
      ],
      "quote",
      vi.fn(),
      { variant: "sideBySide" },
    );
    expect(screen.getAllByText("Total (USDC)")).toHaveLength(2);
    const [bidList] = screen.getAllByTestId("order-book-list");
    expect(
      within(bidList as HTMLElement)
        .getAllByTestId("order-book-total")
        .map((cell) => cell.textContent),
    ).toEqual(["1000", "1090"]);
    expect(screen.getByTestId("grouping-select").textContent).toContain("0.001");
  });

  it("并排盘口保留 marker，首次挂载不触发 flash", () => {
    const options = { variant: "sideBySide" as const, animateLevelChanges: true };
    renderOrderBook([], [{ px: "100", sz: "2", hasMarker: true }], "base", vi.fn(), options);
    expect(screen.getByTestId("order-book-level-marker")).toBeTruthy();
    expect(screen.queryByTestId("order-book-flash")).toBeNull();
  });

  it("renders asks, Spread, and bids in order", () => {
    render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <OrderBook
            spreadMetrics={{ spread: null, spreadPct: null }}
            asks={[{ px: "31", sz: "2" }]}
            bids={[{ px: "30", sz: "3" }]}
            market={market}
            grouping={{
              options: [{ id: "sig:5", label: "0.001" }],
              selectedOptionId: "sig:5",
              disabled: false,
              onSelect: vi.fn(),
            }}
            sizeUnit="base"
            onSizeUnitChange={vi.fn()}
          />
        </TooltipProvider>
      </I18nProvider>,
    );

    const sections = screen
      .getByTestId("order-book")
      .querySelectorAll('[data-testid="order-book-list"], [data-testid="order-book-price-bar"]');
    expect(Array.from(sections, (section) => section.getAttribute("data-side"))).toEqual([
      "ask",
      null,
      "bid",
    ]);
  });

  it("权威 spreadMetrics 覆盖粗分组档价差", () => {
    render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <OrderBook
            asks={[{ px: "2500", sz: "2" }]}
            bids={[{ px: "2400", sz: "3" }]}
            spreadMetrics={{
              spread: new BigNumber("0.1"),
              spreadPct: new BigNumber("0.0040781"),
            }}
            market={market}
            grouping={{
              options: [{ id: "sig:2", label: "100" }],
              selectedOptionId: "sig:2",
              disabled: false,
              onSelect: vi.fn(),
            }}
            sizeUnit="base"
            onSizeUnitChange={vi.fn()}
          />
        </TooltipProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("price-bar-value").textContent).toBe("0.1");
    expect(screen.getByTestId("price-bar-percentage").textContent).toBe("0.004%");
  });

  it("价差用 formatSpread 渲染，不吃 grouping 补零后的档位格式化", () => {
    render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <OrderBook
            asks={[{ px: "4.7", sz: "2" }]}
            bids={[{ px: "4.5", sz: "3" }]}
            spreadMetrics={{
              spread: new BigNumber("0.0457"),
              spreadPct: new BigNumber("0.99296"),
            }}
            market={{
              ...market,
              // 档位格式化补到当前 grouping 的 1 位小数（spot adapter 的真实行为）。
              formatOfficialPrice: (value) => new BigNumber(value).toFormat(1),
              formatSpread: (value) => value.toFixed(),
            }}
            grouping={{
              options: [{ id: "sig:2", label: "0.1" }],
              selectedOptionId: "sig:2",
              disabled: false,
              onSelect: vi.fn(),
            }}
            sizeUnit="base"
            onSizeUnitChange={vi.fn()}
          />
        </TooltipProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("price-bar-value").textContent).toBe("0.0457");
    expect(screen.getByTestId("price-bar-percentage").textContent).toBe("0.993%");
  });

  it("does not render the buy/sell imbalance ratio bar", () => {
    render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <OrderBook
            spreadMetrics={{ spread: null, spreadPct: null }}
            asks={[{ px: "31", sz: "2" }]}
            bids={[{ px: "30", sz: "3" }]}
            market={market}
            grouping={{
              options: [{ id: "sig:5", label: "0.001" }],
              selectedOptionId: "sig:5",
              disabled: false,
              onSelect: vi.fn(),
            }}
            sizeUnit="base"
            onSizeUnitChange={vi.fn()}
          />
        </TooltipProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("order-book-progress")).toBeNull();
  });

  it("renders a centered fixed stack of 11 asks, Spread, and 11 bids with 2px gaps", () => {
    renderOrderBook();

    const [askList, bidList] = screen.getAllByTestId("order-book-list");
    expect(within(askList as HTMLElement).getAllByTestId("order-book-row")).toHaveLength(11);
    expect(within(bidList as HTMLElement).getAllByTestId("order-book-row")).toHaveLength(11);
    expect(screen.queryByRole("button", { name: "ask price 112" })).toBeNull();
    expect(screen.queryByRole("button", { name: "bid price 89" })).toBeNull();
  });

  it("normalizes depth and hover overlay against only the fixed visible levels", () => {
    renderOrderBook();

    const [, bidList] = screen.getAllByTestId("order-book-list");
    const bidRows = within(bidList as HTMLElement).getAllByTestId("order-book-row");
    const outerVisibleBidDepth = bidRows[10]?.querySelector("[data-depth-ratio]");
    expect(outerVisibleBidDepth?.getAttribute("data-depth-ratio")).toBe("100.00");

    const thirdBid = bidRows[2];
    fireEvent.mouseEnter(thirdBid as HTMLElement);
    // 3 行 × 23px + 2 道 2px 行距 = 73：高亮块要盖满这三行连同它们之间的缝。
    expect(
      within(bidList as HTMLElement)
        .getByTestId("order-book-hover-overlay")
        .getAttribute("data-highlight-height"),
    ).toBe("73");
  });

  it("hover 累计浮层按四行契约展示距离，并委托盘口 quote formatter", () => {
    const formatOrderBookQuoteValue = vi.fn((value: BigNumber) => value.toFormat(0));
    renderOrderBook([{ px: "3500", sz: "2" }], [], "base", vi.fn(), {
      referenceMid: "2500",
      market: {
        baseCoin: "ETH",
        quoteCoin: "USDC",
        formatOfficialPrice: (value) => value,
        formatSize: (value) => value,
        formatOrderBookQuoteValue,
      },
    });

    const priceCell = screen.getByText("3500");
    fireEvent.mouseEnter(priceCell.closest('[data-testid="order-book-row"]') as HTMLElement);

    const tooltip = screen.getByRole("tooltip");
    expect(Array.from(tooltip.children, (line) => line.textContent)).toEqual([
      "Distance from Mid40.0000%",
      "Average Price3500",
      "Total (ETH)2",
      "Total (USDC)7,000",
    ]);
    expect(formatOrderBookQuoteValue).toHaveBeenCalledWith(new BigNumber("7000"));
  });

  it("perps mid 未就绪时展示占位，不产生 NaN / Infinity", () => {
    renderOrderBook([], [{ px: "1400", sz: "1" }], "base", vi.fn(), {
      referenceMid: null,
    });

    const priceCell = screen.getByText("1400");
    fireEvent.mouseEnter(priceCell.closest('[data-testid="order-book-row"]') as HTMLElement);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("Distance from Mid—");
    expect(tooltip.textContent).not.toMatch(/NaN|Infinity/);
  });

  it("未启用 mid 语义的市场保持原三行浮层", () => {
    renderOrderBook([], [{ px: "100", sz: "1" }]);

    const priceCell = screen.getByText("100");
    fireEvent.mouseEnter(priceCell.closest('[data-testid="order-book-row"]') as HTMLElement);

    const tooltip = screen.getByRole("tooltip");
    expect(Array.from(tooltip.children)).toHaveLength(3);
    expect(within(tooltip).queryByText("Distance from Mid")).toBeNull();
  });

  it("单位是受控值：选择只上报，调用方 rerender 后才更新表头", () => {
    const onSizeUnitChange = vi.fn();
    const view = renderOrderBook([], [], "base", onSizeUnitChange);

    fireEvent.keyDown(screen.getByTestId("unit-select"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "USDC" }));

    expect(onSizeUnitChange).toHaveBeenCalledWith("quote");
    expect(screen.getByText("Size (HYPE)")).toBeTruthy();

    view.rerender(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <OrderBook
            spreadMetrics={{ spread: null, spreadPct: null }}
            asks={[]}
            bids={[]}
            market={market}
            grouping={{
              options: [{ id: "sig:5", label: "0.001" }],
              selectedOptionId: "sig:5",
              disabled: false,
              onSelect: vi.fn(),
            }}
            sizeUnit="quote"
            onSizeUnitChange={onSizeUnitChange}
          />
        </TooltipProvider>
      </I18nProvider>,
    );
    expect(screen.getByText("Size (USDC)")).toBeTruthy();
  });

  it("HIP-3 抵押币符号解析不到（supportsQuoteUnit=false）→ 数量恒 base、点击 payload 也 base", () => {
    const onSizeUnitChange = vi.fn();
    const onLevelClick = vi.fn();
    // 即使外部 sizeUnit 是 quote，也不得把 quote 切进去（SIGLA-595 降级口径）。
    render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <OrderBook
            spreadMetrics={{ spread: null, spreadPct: null }}
            asks={[{ px: "101", sz: "2" }]}
            bids={[{ px: "100", sz: "3" }]}
            market={{ ...market, quoteCoin: "", supportsQuoteUnit: false }}
            grouping={{
              options: [{ id: "sig:5", label: "0.001" }],
              selectedOptionId: "sig:5",
              disabled: false,
              onSelect: vi.fn(),
            }}
            sizeUnit="quote"
            onSizeUnitChange={onSizeUnitChange}
            onLevelClick={onLevelClick}
          />
        </TooltipProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("unit-select")).toBeNull();
    expect(screen.getByTestId("unit-base-only").textContent).toBe("HYPE");
    // 数量列仍按 base 渲染（formatSize 原值），不因外部 quote 偏好而切单位。
    const sizeCell = screen.getByRole("button", { name: "bid size 3" });
    expect(sizeCell.textContent).toBe("3");
    fireEvent.click(sizeCell);
    expect(onLevelClick).toHaveBeenCalledWith(
      expect.objectContaining({ unit: "base", column: "size" }),
    );
  });
});
