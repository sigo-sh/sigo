import { expect, type Page } from "@playwright/test";
import BigNumber from "bignumber.js";

import { normalizeDisplayDecimal } from "../displayDecimal";
import type { L2FixtureBook, L2FixtureLevel } from "./orderBookFixture";

const DEPTH = 10;

export interface OrderBookRowSnapshot {
  readonly price: string;
  readonly size: string;
  readonly total: string;
}

export interface OrderBookSnapshot {
  readonly asks: readonly OrderBookRowSnapshot[];
  readonly bids: readonly OrderBookRowSnapshot[];
  readonly spread: string;
  readonly spreadPercent: string;
}

function buildRows(levels: readonly L2FixtureLevel[]): OrderBookRowSnapshot[] {
  let total = new BigNumber(0);
  return levels.slice(0, DEPTH).map(({ px, sz }) => {
    total = total.plus(sz);
    return {
      price: new BigNumber(px).toFixed(),
      size: new BigNumber(sz).toFixed(),
      total: total.toFixed(),
    };
  });
}

export function buildExpectedOrderBookSnapshot(book: L2FixtureBook): OrderBookSnapshot {
  const bids = buildRows(book.levels[0]);
  const asksBestFirst = buildRows(book.levels[1]);
  const bestBid = new BigNumber(book.levels[0][0]?.px ?? Number.NaN);
  const bestAsk = new BigNumber(book.levels[1][0]?.px ?? Number.NaN);
  if (!bestBid.isFinite() || !bestAsk.isFinite()) {
    throw new Error("FIXTURE_GAP: Order Book fixture 缺少最优买卖价");
  }
  const spread = bestAsk.minus(bestBid);
  return {
    asks: asksBestFirst.reverse(),
    bids,
    spread: spread.toFixed(),
    spreadPercent: spread.dividedBy(bestBid).multipliedBy(100).toFixed(3),
  };
}

function normalizeRow(values: readonly string[]): OrderBookRowSnapshot {
  const [price, size, total] = values;
  if (!price || !size || !total) {
    throw new Error(
      `REFERENCE_DRIFT: 盘口行不再是 Price / Size / Total 三列：${values.join(" | ")}`,
    );
  }
  return {
    price: normalizeDisplayDecimal(price),
    size: normalizeDisplayDecimal(size),
    total: normalizeDisplayDecimal(total),
  };
}

async function extractSiglaRows(page: Page, side: "ask" | "bid"): Promise<OrderBookRowSnapshot[]> {
  const rows = page.locator(
    `[data-testid="order-book-row"][data-side="${side}"]:not([data-empty="true"])`,
  );
  await expect(rows.first()).toBeVisible();
  const values = await rows.evaluateAll((elements) =>
    elements.map((element) => {
      const cell = (testId: string): string =>
        element.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.innerText.trim() ?? "";
      return [cell("order-book-price"), cell("order-book-size"), cell("order-book-total")];
    }),
  );
  return values.map(normalizeRow);
}

function parseSpreadText(value: string): Pick<OrderBookSnapshot, "spread" | "spreadPercent"> {
  const match = value.match(/([\d,.]+)\s*\(?([\d,.]+)%\)?/);
  if (!match?.[1] || !match[2]) {
    throw new Error(`REFERENCE_DRIFT: 无法解析盘口 spread：${value}`);
  }
  return {
    spread: normalizeDisplayDecimal(match[1]),
    spreadPercent: new BigNumber(match[2].replaceAll(",", "")).toFixed(3),
  };
}

export async function extractSiglaOrderBookSnapshot(page: Page): Promise<OrderBookSnapshot> {
  await expect(page.getByTestId("order-book")).toBeVisible();
  const spread = page.getByTestId("order-book-price-bar");
  await expect(spread).toHaveText(/\d/);
  const spreadText = await spread.innerText();
  const [asks, bids] = await Promise.all([
    extractSiglaRows(page, "ask"),
    extractSiglaRows(page, "bid"),
  ]);
  return { asks: asks.slice(-DEPTH), bids: bids.slice(0, DEPTH), ...parseSpreadText(spreadText) };
}

export async function extractHyperliquidOrderBookSnapshot(page: Page): Promise<OrderBookSnapshot> {
  const content = page.locator("#marketDataContent");
  await expect(content).toBeVisible();
  const raw = await content.evaluate((element) => {
    const grid = element.firstElementChild as HTMLElement | null;
    if (!grid) throw new Error("REFERENCE_DRIFT: 官方盘口缺少行网格");
    const children = [...grid.children] as HTMLElement[];
    const separatorIndex = children.findIndex((child) =>
      child.innerText.trim().startsWith("Spread"),
    );
    if (separatorIndex < 0) {
      throw new Error("REFERENCE_DRIFT: 官方盘口找不到买卖分隔行");
    }
    const rows = (items: HTMLElement[]): string[][] =>
      items
        .map((child) =>
          child.innerText
            .split("\n")
            .map((part) => part.trim())
            .filter(Boolean),
        )
        .filter((values) => values.length === 3 && values.every((value) => /[\d,.]+/.test(value)));
    return {
      asks: rows(children.slice(0, separatorIndex)),
      bids: rows(children.slice(separatorIndex + 1)),
      spread: children[separatorIndex]?.innerText.trim() ?? "",
    };
  });
  return {
    asks: raw.asks.slice(-DEPTH).map(normalizeRow),
    bids: raw.bids.slice(0, DEPTH).map(normalizeRow),
    ...parseSpreadText(raw.spread),
  };
}
