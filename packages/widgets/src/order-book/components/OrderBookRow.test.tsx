import type { JSX } from "react";
// eslint-disable-next-line import-x/no-extraneous-dependencies -- List 的可访问名称消费 Lingui peer i18n。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { OrderBook } from "../model/OrderBook";
import { projectOrderBookDepth } from "../model/OrderBookDepthProjection";
import type { MarketConfig } from "../types";
import { OrderBookList } from "./OrderBookList";
import { OrderBookRow } from "./OrderBookRow";

const market: MarketConfig = {
  baseCoin: "ETH",
  quoteCoin: "USDC",
  formatOfficialPrice: (value) => value,
  formatSize: (value) => value,
  formatOrderBookQuoteValue: (value: BigNumber) => `quote:${value.toFixed()}`,
};

describe("OrderBookRow 逐列点击 intent", () => {
  it("三个单元各自可聚焦，并上报同一档位、side、column 与当前单位", () => {
    const onLevelClick = vi.fn();
    const level = { px: "100", sz: "2", total: "5", totalQuote: "500" };
    render(
      <OrderBookRow
        market={market}
        side="bid"
        level={level}
        itemHeight={20}
        book={new OrderBook({ bids: [level], asks: [] })}
        unit="quote"
        onLevelClick={onLevelClick}
      />,
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    for (const button of buttons) expect(button.getAttribute("tabindex")).not.toBe("-1");

    fireEvent.click(screen.getByTestId("order-book-price"));
    fireEvent.click(screen.getByTestId("order-book-size"));
    fireEvent.click(screen.getByTestId("order-book-total"));

    const clickedLevel = {
      px: level.px,
      sz: level.sz,
      total: level.total,
      totalQuote: level.totalQuote,
    };
    expect(onLevelClick.mock.calls.map(([intent]) => intent)).toEqual([
      { level: clickedLevel, side: "bid", column: "price", unit: "quote" },
      { level: clickedLevel, side: "bid", column: "size", unit: "quote" },
      { level: clickedLevel, side: "bid", column: "total", unit: "quote" },
    ]);
  });
});

describe("OrderBookRow 无 onLevelClick = 只读档位", () => {
  it("不渲染 button，但三列数值照常展示", () => {
    const level = { px: "100", sz: "2", total: "5", totalQuote: "500" };
    render(
      <OrderBookRow
        market={market}
        side="ask"
        level={level}
        itemHeight={20}
        book={new OrderBook({ bids: [], asks: [level] })}
        unit="base"
      />,
    );

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByTestId("order-book-price").textContent).toBe("100");
    expect(screen.getByTestId("order-book-size").textContent).toBe("2");
    expect(screen.getByTestId("order-book-total").textContent).toBe("5");
  });

  it("有 onLevelClick 时三列各为可聚焦 button", () => {
    const level = { px: "100", sz: "2", total: "5", totalQuote: "500" };
    render(
      <OrderBookRow
        market={market}
        side="ask"
        level={level}
        itemHeight={20}
        book={new OrderBook({ bids: [], asks: [level] })}
        unit="base"
        onLevelClick={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("button")).toHaveLength(3);
  });
});

describe("OrderBookRow Size / Total 展示契约", () => {
  it("quote unit 逐档计价 SIZE，并按各档名义价值累计 TOTAL", () => {
    const levels = projectOrderBookDepth([
      { px: "100", sz: "10" },
      { px: "90", sz: "1" },
    ]);
    const book = new OrderBook({ bids: levels, asks: [] });

    render(
      <>
        {levels.map((level) => (
          <OrderBookRow
            key={level.px}
            market={market}
            side="bid"
            level={level}
            itemHeight={20}
            book={book}
            unit="quote"
          />
        ))}
      </>,
    );

    expect(screen.getAllByTestId("order-book-size").map((cell) => cell.textContent)).toEqual([
      "quote:1000",
      "quote:90",
    ]);
    expect(screen.getAllByTestId("order-book-total").map((cell) => cell.textContent)).toEqual([
      "quote:1000",
      "quote:1090",
    ]);
  });

  it("base unit 继续应用市场 size formatter", () => {
    const level = {
      px: "0.009001",
      sz: "34647",
      total: "11686709",
      totalQuote: "105193.9",
    };

    render(
      <OrderBookRow
        market={{ ...market, formatSize: (value) => `base:${value}` }}
        side="ask"
        level={level}
        itemHeight={20}
        book={new OrderBook({ bids: [], asks: [level] })}
        unit="base"
      />,
    );

    expect(screen.getByTestId("order-book-size").textContent).toBe("base:34647");
    expect(screen.getByTestId("order-book-total").textContent).toBe("base:11686709");
  });
});

describe("OrderBookRow 深度条", () => {
  it("买卖两侧均左锚向右生长、使用语义色 15% alpha，并共享双侧最大深度", () => {
    const bidLevel = { px: "100", sz: "2", total: "5", totalQuote: "500" };
    const askLevel = { px: "101", sz: "1", total: "3", totalQuote: "303" };
    const book = new OrderBook({ bids: [bidLevel], asks: [askLevel] });

    render(
      <>
        <OrderBookRow
          market={market}
          side="ask"
          level={askLevel}
          itemHeight={20}
          book={book}
          unit="base"
        />
        <OrderBookRow
          market={market}
          side="bid"
          level={bidLevel}
          itemHeight={20}
          book={book}
          unit="base"
        />
      </>,
    );

    const [askRow, bidRow] = screen.getAllByTestId("order-book-row");
    const askBar = askRow?.querySelector<HTMLElement>("span[aria-hidden]");
    const bidBar = bidRow?.querySelector<HTMLElement>("span[aria-hidden]");

    expect(askBar?.classList.contains("left-0")).toBe(true);
    expect(askBar?.classList.contains("bg-short/15")).toBe(true);
    expect(askBar?.classList.contains("right-0")).toBe(false);
    expect(askBar?.classList.contains("bg-short/20")).toBe(false);
    expect(askBar?.style.width).toBe("60%");
    expect(bidBar?.classList.contains("left-0")).toBe(true);
    expect(bidBar?.classList.contains("bg-long/15")).toBe(true);
    expect(bidBar?.classList.contains("right-0")).toBe(false);
    expect(bidBar?.classList.contains("bg-long/20")).toBe(false);
    expect(bidBar?.style.width).toBe("100%");
  });

  it("空占位行不渲染深度条", () => {
    render(
      <OrderBookRow
        market={market}
        side="ask"
        level={null}
        itemHeight={20}
        book={new OrderBook({ bids: [], asks: [] })}
        unit="base"
      />,
    );

    expect(screen.getByTestId("order-book-row").querySelector("span[aria-hidden]")).toBeNull();
  });
});

describe("OrderBookRow 中立档位标记", () => {
  it("仅在标记档位左侧渲染 4x4 圆点且不改变三个可点击单元", () => {
    const level = { px: "100", sz: "2", total: "2", totalQuote: "200", hasMarker: true };
    render(
      <OrderBookRow
        market={market}
        side="bid"
        level={level}
        itemHeight={23}
        book={new OrderBook({ bids: [level], asks: [] })}
        unit="base"
        onLevelClick={vi.fn()}
      />,
    );

    const marker = screen.getByTestId("order-book-level-marker");
    expect(marker.className).toContain("size-1");
    expect(marker.className).toContain("rounded-full");
    expect(screen.getAllByRole("button")).toHaveLength(3);
  });

  it("未命中档位不渲染 marker，三个可点击单元照旧", () => {
    const level = { px: "100", sz: "2", total: "2", totalQuote: "200" };
    render(
      <OrderBookRow
        market={market}
        side="bid"
        level={level}
        itemHeight={23}
        book={new OrderBook({ bids: [level], asks: [] })}
        unit="base"
        onLevelClick={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("order-book-level-marker")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(3);
  });

  it("空占位行不渲染 marker", () => {
    render(
      <OrderBookRow
        market={market}
        side="ask"
        level={null}
        itemHeight={23}
        book={new OrderBook({ bids: [], asks: [] })}
        unit="base"
      />,
    );

    expect(screen.queryByTestId("order-book-level-marker")).toBeNull();
  });
});

describe("OrderBookRow 档位变化 flash", () => {
  const book = new OrderBook({ bids: [], asks: [] });
  const renderRow = (
    level: { px: string; sz: string; total: string; totalQuote: string },
    options: {
      side?: "bid" | "ask";
      unit?: "base" | "quote";
      animate?: boolean;
      variant?: "stack" | "sideBySide";
    } = {},
  ): JSX.Element => (
    <OrderBookRow
      market={market}
      side={options.side ?? "bid"}
      level={level}
      itemHeight={20}
      book={book}
      unit={options.unit ?? "base"}
      animateLevelChanges={options.animate ?? true}
      variant={options.variant}
    />
  );

  it("首次挂载不闪；同价位 Size 变化后整行闪一次 bid=long 色，层不吃事件", () => {
    const { rerender } = render(renderRow({ px: "100", sz: "2", total: "5", totalQuote: "500" }));
    expect(screen.queryByTestId("order-book-flash")).toBeNull();

    rerender(renderRow({ px: "100", sz: "3", total: "6", totalQuote: "600" }));
    const flash = screen.getByTestId("order-book-flash");
    expect(flash.className).toContain("bg-long/35");
    expect(flash.className).toContain("order-book-flash");
    expect(flash.className).toContain("pointer-events-none");
    expect(flash.className).toContain("inset-0");
    expect(flash.className).toContain("motion-reduce:hidden");
  });

  it("仅 Total 变化也闪；ask 用 short 色；每次变化重挂一个新层（动画从头播）", () => {
    const { rerender } = render(
      renderRow({ px: "101", sz: "1", total: "3", totalQuote: "303" }, { side: "ask" }),
    );
    rerender(renderRow({ px: "101", sz: "1", total: "4", totalQuote: "404" }, { side: "ask" }));
    const first = screen.getByTestId("order-book-flash");
    expect(first.className).toContain("bg-short/35");

    rerender(renderRow({ px: "101", sz: "1", total: "5", totalQuote: "505" }, { side: "ask" }));
    const second = screen.getByTestId("order-book-flash");
    expect(second).not.toBe(first);
  });

  it("展示串不变（sz 原样重推）不闪", () => {
    const { rerender } = render(renderRow({ px: "100", sz: "2", total: "5", totalQuote: "500" }));
    rerender(renderRow({ px: "100", sz: "2", total: "5", totalQuote: "500" }));
    expect(screen.queryByTestId("order-book-flash")).toBeNull();
  });

  it("切换 Size 单位导致展示串变化不算档位变化，不闪", () => {
    const level = { px: "100", sz: "2", total: "5", totalQuote: "500" };
    const { rerender } = render(renderRow(level, { unit: "base" }));
    rerender(renderRow(level, { unit: "quote" }));
    expect(screen.queryByTestId("order-book-flash")).toBeNull();
  });

  it("animateLevelChanges=false 时值变不插 flash 层", () => {
    const { rerender } = render(
      renderRow({ px: "100", sz: "2", total: "5", totalQuote: "500" }, { animate: false }),
    );
    rerender(renderRow({ px: "100", sz: "3", total: "6", totalQuote: "600" }, { animate: false }));
    expect(screen.queryByTestId("order-book-flash")).toBeNull();
  });

  it("并排只读行同价位累计量变化仍闪，切单位不重挂 flash", () => {
    const options = { variant: "sideBySide" as const };
    const { rerender } = render(
      renderRow({ px: "100", sz: "2", total: "5", totalQuote: "500" }, options),
    );
    rerender(renderRow({ px: "100", sz: "2", total: "6", totalQuote: "600" }, options));
    const flash = screen.getByTestId("order-book-flash");
    expect(flash.className).toContain("bg-long/35");
    rerender(
      renderRow(
        { px: "100", sz: "2", total: "6", totalQuote: "600" },
        { ...options, unit: "quote" },
      ),
    );
    expect(screen.getByTestId("order-book-flash")).toBe(flash);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("盘口列表里价位换槽（px 变）与空行不闪", () => {
    const i18n = setupI18n({ locale: "en", messages: { en: {} } });
    const list = (levels: Array<{ px: string; sz: string; total: string; totalQuote: string }>) => (
      <I18nProvider i18n={i18n}>
        <OrderBookList
          market={market}
          side="bid"
          levels={levels}
          showItemLen={3}
          itemHeight={20}
          rowGap={0}
          book={book}
          unit="base"
          animateLevelChanges
        />
      </I18nProvider>
    );
    const { rerender } = render(list([{ px: "100", sz: "2", total: "2", totalQuote: "200" }]));
    rerender(
      list([
        { px: "99", sz: "4", total: "4", totalQuote: "396" },
        { px: "98", sz: "1", total: "5", totalQuote: "494" },
      ]),
    );
    expect(screen.queryByTestId("order-book-flash")).toBeNull();
  });
});
