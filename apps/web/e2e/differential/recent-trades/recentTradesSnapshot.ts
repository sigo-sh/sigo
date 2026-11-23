import { expect, type Page } from "@playwright/test";

import { normalizeDisplayDecimal } from "../displayDecimal";
import type { TradeFixtureRow } from "./recentTradesFixture";

const DEPTH = 10;
const OFFICIAL_BUY_COLOR = "rgb(31, 166, 125)";
const OFFICIAL_SELL_COLOR = "rgb(237, 112, 136)";

export interface RecentTradeRowSnapshot {
  readonly time: string;
  readonly price: string;
  readonly size: string;
  readonly side: "buy" | "sell";
}

export type RecentTradesSnapshot = readonly RecentTradeRowSnapshot[];

function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString("en-GB", {
    hour12: false,
    timeZone: "UTC",
  });
}

export function buildExpectedRecentTrades(
  newestBatch: readonly TradeFixtureRow[],
  previous: RecentTradesSnapshot = [],
): RecentTradesSnapshot {
  const current = [...newestBatch].reverse().map((row) => ({
    time: formatTime(row.time),
    price: normalizeDisplayDecimal(row.px),
    size: normalizeDisplayDecimal(row.sz),
    side: row.side === "B" ? ("buy" as const) : ("sell" as const),
  }));
  return current.concat(previous).slice(0, DEPTH);
}

export async function openSiglaTrades(page: Page): Promise<void> {
  await page.getByTestId("tab-trades").click();
  await expect(page.getByTestId("recent-trades")).toBeVisible();
}

export async function openHyperliquidTrades(page: Page): Promise<void> {
  await page.getByText("Trades", { exact: true }).first().click();
  await expect(page.getByText("Time", { exact: true }).first()).toBeVisible();
}

export async function extractSiglaRecentTrades(page: Page): Promise<RecentTradesSnapshot> {
  const rows = page.getByTestId("recent-trade-row");
  await expect(rows.first()).toBeVisible();
  const values = await rows.evaluateAll((elements) =>
    elements.slice(0, 10).map((element) => {
      const cell = (testId: string): string =>
        element.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.innerText.trim() ?? "";
      return {
        time: cell("recent-trade-time"),
        price: cell("recent-trade-price"),
        size: cell("recent-trade-size"),
        side: element.getAttribute("data-side"),
      };
    }),
  );
  return values.map(({ time, price, size, side }) => {
    if (side !== "buy" && side !== "sell") {
      throw new Error(`PRODUCT_MISMATCH: Sigla Trades 行缺少有效 side：${String(side)}`);
    }
    return {
      time,
      price: normalizeDisplayDecimal(price),
      size: normalizeDisplayDecimal(size),
      side,
    };
  });
}

export async function extractHyperliquidRecentTrades(page: Page): Promise<RecentTradesSnapshot> {
  const rows = await page.locator("body").evaluate(
    (element, colors) => {
      const isTime = (value: string): boolean => /^\d{2}:\d{2}:\d{2}$/.test(value);
      const result: Array<{
        time: string;
        price: string;
        size: string;
        color: string;
      }> = [];
      for (const candidate of element.querySelectorAll<HTMLElement>("div")) {
        if (getComputedStyle(candidate).display !== "grid") continue;
        const cells = [...candidate.children]
          .map((child) => (child as HTMLElement).innerText?.trim() ?? "")
          .filter(Boolean);
        if (cells.length !== 3 || !isTime(cells[2] ?? "")) continue;
        const priceElement = candidate.children[0] as HTMLElement | undefined;
        const coloredPrice = priceElement
          ? [...priceElement.querySelectorAll<HTMLElement>("*")].find((node) => {
              const color = getComputedStyle(node).color;
              return color === colors.buy || color === colors.sell;
            })
          : undefined;
        result.push({
          price: cells[0] ?? "",
          size: cells[1] ?? "",
          time: cells[2] ?? "",
          color: coloredPrice ? getComputedStyle(coloredPrice).color : "",
        });
      }
      return result
        .filter((row) => row.color === colors.buy || row.color === colors.sell)
        .slice(0, 10);
    },
    { buy: OFFICIAL_BUY_COLOR, sell: OFFICIAL_SELL_COLOR },
  );
  if (rows.length === 0) {
    throw new Error("REFERENCE_DRIFT: 官方 Trades 找不到三列成交行或方向颜色已变化");
  }
  return rows.map(({ time, price, size, color }) => ({
    time,
    price: normalizeDisplayDecimal(price),
    size: normalizeDisplayDecimal(size),
    side: color === OFFICIAL_BUY_COLOR ? "buy" : "sell",
  }));
}
