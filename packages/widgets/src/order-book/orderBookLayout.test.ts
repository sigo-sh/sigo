import { describe, expect, it } from "vitest";

import {
  calculateLargeOrderBookLevels,
  calculateOrderBookHeight,
  calculateOrderBookHoverHeight,
  calculateStackedOrderBookLevels,
  calculateStackedOrderBookPaneHeight,
  fitOrderBookStack,
  ORDER_BOOK_ITEM_HEIGHT,
  ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT,
  ORDER_BOOK_LAYOUT,
  ORDER_BOOK_MIN_HEIGHT,
  ORDER_BOOK_PANEL_MIN_HEIGHT,
  ORDER_BOOK_ROW_GAP,
  ORDER_BOOK_STACK_HEIGHT,
  ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT,
  ORDER_BOOK_STACKED_TRADES_MIN_HEIGHT,
  ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE,
} from "./orderBookLayout";

describe("Order Book fixed layout", () => {
  it("publishes 11 levels per side with 23px rows and 2px gaps", () => {
    expect(ORDER_BOOK_LAYOUT).toEqual({ showItemLen: 11, itemHeight: 23, rowGap: 2 });
    expect(ORDER_BOOK_STACK_HEIGHT).toBe(573);
    expect(ORDER_BOOK_MIN_HEIGHT).toBe(637);
    expect(ORDER_BOOK_PANEL_MIN_HEIGHT).toBe(675);
  });

  it("累计高亮块覆盖行高与行间距", () => {
    expect(calculateOrderBookHoverHeight(0)).toBe(0);
    expect(calculateOrderBookHoverHeight(1)).toBe(23);
    expect(calculateOrderBookHoverHeight(3)).toBe(73);
  });

  it("Stacked 按可用高度对称收放档位且不超过 11 档", () => {
    expect(calculateStackedOrderBookLevels(undefined)).toBe(7);
    expect(calculateStackedOrderBookLevels(ORDER_BOOK_PANEL_MIN_HEIGHT)).toBe(7);
    expect(calculateStackedOrderBookLevels(800)).toBe(10);
    expect(calculateStackedOrderBookLevels(1_400)).toBe(11);
    expect(calculateStackedOrderBookLevels(320)).toBe(1);
  });

  it("Stacked 任何可用高度都给 Trades 留出可用数据区", () => {
    // 起点 = 「单档盘口 + Trades 下限」这条解析地板；再低就只能靠 clamp 兜底，谈不上分配。
    const floorHeight =
      ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT +
      calculateOrderBookHeight(1) +
      ORDER_BOOK_STACKED_TRADES_MIN_HEIGHT;
    const starved: Array<{ available: number; tradesHeight: number }> = [];
    for (let available = floorHeight; available <= 1_400; available += 1) {
      const tradesHeight = available - calculateStackedOrderBookPaneHeight(available);
      if (tradesHeight < ORDER_BOOK_STACKED_TRADES_MIN_HEIGHT) {
        starved.push({ available, tradesHeight });
      }
    }

    expect(starved).toEqual([]);
  });

  it("Tab 档位区按实测高度对称减档，封顶 11 档", () => {
    expect(fitOrderBookStack(undefined)).toEqual(ORDER_BOOK_LAYOUT);
    expect(fitOrderBookStack(ORDER_BOOK_STACK_HEIGHT)).toEqual({
      showItemLen: 11,
      itemHeight: ORDER_BOOK_ITEM_HEIGHT,
      rowGap: ORDER_BOOK_ROW_GAP,
    });
    expect(fitOrderBookStack(273).showItemLen).toBe(5);
    expect(fitOrderBookStack(173).showItemLen).toBe(3);
    expect(fitOrderBookStack(773).showItemLen).toBe(11);
  });

  it("Tab 行高恒 23px：栈高不超过容器，多余高度留空而不拉伸行", () => {
    const overflow: Array<{ available: number; used: number }> = [];
    for (let available = ORDER_BOOK_STACK_HEIGHT; available <= 900; available += 1) {
      const { showItemLen, itemHeight, rowGap } = fitOrderBookStack(available);
      expect(itemHeight).toBe(ORDER_BOOK_ITEM_HEIGHT);
      const rowCount = showItemLen * 2 + 1;
      const used = rowCount * itemHeight + (rowCount - 1) * rowGap;
      if (used > available) overflow.push({ available, used });
    }

    expect(overflow).toEqual([]);
    expect(fitOrderBookStack(900).showItemLen).toBe(ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE);
  });

  it("Tab 档位随档位区高度单调不减", () => {
    let previous = fitOrderBookStack(50).showItemLen;
    for (let available = 51; available <= 900; available += 1) {
      const levels = fitOrderBookStack(available).showItemLen;
      expect(levels).toBeGreaterThanOrEqual(previous);
      previous = levels;
    }
  });

  it("Large 同样按可用高度收放，封顶固定 11 档", () => {
    expect(calculateLargeOrderBookLevels(undefined)).toBe(11);
    expect(calculateLargeOrderBookLevels(ORDER_BOOK_PANEL_MIN_HEIGHT)).toBe(11);
    expect(calculateLargeOrderBookLevels(900)).toBe(11);
    expect(calculateLargeOrderBookLevels(630)).toBe(10);
    expect(calculateLargeOrderBookLevels(300)).toBe(3);
    expect(calculateLargeOrderBookLevels(120)).toBe(1);
  });

  it("Large 任何可用高度下 pane 都容得下算出来的档数", () => {
    // pane = 38px 标题行 + 盘口自身；起点取单档所需高度，再低就是 clamp 的兜底区。
    const paneHeightFor = (levelsPerSide: number): number =>
      ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT + calculateOrderBookHeight(levelsPerSide);
    const overflowing: Array<{ available: number; paneHeight: number }> = [];
    for (let available = paneHeightFor(1); available <= 1_400; available += 1) {
      const paneHeight = paneHeightFor(calculateLargeOrderBookLevels(available));
      if (paneHeight > available) overflowing.push({ available, paneHeight });
    }

    expect(overflowing).toEqual([]);
  });

  it("Large 档位随可用高度单调不减", () => {
    let previous = calculateLargeOrderBookLevels(120);
    for (let available = 121; available <= 900; available += 1) {
      const levels = calculateLargeOrderBookLevels(available);
      expect(levels).toBeGreaterThanOrEqual(previous);
      previous = levels;
    }
  });

  it("按动态档数计算盘口自身高度", () => {
    expect(calculateOrderBookHeight(7)).toBe(437);
    expect(calculateOrderBookHeight(11)).toBe(637);
    // 675px 行情槽 → 7+7 档 → pane 481，剩下 194 归 Trades。
    expect(calculateStackedOrderBookPaneHeight(ORDER_BOOK_PANEL_MIN_HEIGHT)).toBe(481);
  });
});
