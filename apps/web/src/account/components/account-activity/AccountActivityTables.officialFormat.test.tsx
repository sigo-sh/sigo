// @vitest-environment jsdom
/**
 * 历史表的官方展示口径（`docs/spikes/hl-account-panel-columns/FINDINGS.md`「展示约定」）：
 * 价格保留官方尾零（`2,800.0`，perps / spot 走市场实体的展示门，共享投影不动）；Order History 的
 * Type 列与挂单同口径，trailing stop 印官方短名「Trailing Stop」。market 用真实体——格式正是被测对象。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { Fill, HistoricalOrder, PerpMarket } from "@sigla/perps/testing";
import { SpotFill, SpotMarket } from "@sigla/spot/testing";

import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountOrderHistoryTable, AccountTradeHistoryTable } from "./AccountActivityTables";
import type { AccountActivityWindowModel } from "./panel/accountActivityWindowModel";

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

const ordering = null;
const onOrderingChange = (): void => undefined;
const perpMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
// HIP-3：coin 恒为 `{dex}:{coin}`，表格 Market 格原样保留前缀。
const hip3Market = new PerpMarket({
  coin: "xyz:NVDA",
  assetIndex: 110000,
  szDecimals: 3,
  maxLeverage: 10,
  onlyIsolated: true,
  isDelisted: false,
  perpDex: "xyz",
});
const spotMarket = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x1",
  isCanonical: true,
  isStrict: false,
});

function windowModel(count: number): AccountActivityWindowModel {
  return {
    matchingCount: count,
    totalCount: count,
    hasActiveFilters: false,
    onClearFilters: () => undefined,
  };
}

function identity(type: "perps" | "spot", marketKey: string, marketLabel: string) {
  return { type, side: "buy" as const, marketKey, marketLabel };
}

/** 表体各行第 `column` 格的文本。 */
function columnTexts(column: number): ReadonlyArray<string | null | undefined> {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[column]?.textContent);
}

describe("AccountActivityTables 官方展示口径", () => {
  afterEach(cleanup);

  it("价格保留官方尾零（perps / spot 走市场展示门）；Order History 的 trailing stop Type 印官方短名", () => {
    const perpFill = new Fill({
      oid: 5,
      tid: 5,
      coin: "ETH",
      side: "sell",
      price: "2800",
      size: "0.1",
      timestamp: 2,
      fee: "0",
      closedPnl: "0",
      hash: "0x5",
    });
    const spotFill = new SpotFill({
      oid: 6,
      tid: 6,
      coin: "@1",
      side: "buy",
      price: "4.6",
      size: "2",
      timestamp: 1,
      crossed: false,
      fee: "0",
      feeToken: "USDC",
      closedPnl: "0",
      hash: "0x6",
    });
    const hip3Fill = new Fill({
      oid: 9,
      tid: 9,
      coin: "xyz:NVDA",
      side: "buy",
      price: "180",
      size: "1",
      timestamp: 0,
      fee: "0",
      closedPnl: "0",
      hash: "0x9",
    });
    render(
      <AccountTradeHistoryTable
        rows={[
          {
            ...identity("perps", "perp:ETH", "ETH-USDC"),
            type: "perps",
            role: perpFill.role,
            fill: perpFill,
            market: perpMarket,
          },
          {
            ...identity("spot", "spot:@1", "HYPE/USDC"),
            type: "spot",
            role: spotFill.role,
            fill: spotFill,
            market: spotMarket,
          },
          {
            ...identity("perps", "perp:xyz:NVDA", "xyz:NVDA-USDC"),
            type: "perps",
            role: hip3Fill.role,
            fill: hip3Fill,
            market: hip3Market,
          },
        ]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel(3)}
      />,
    );
    expect(screen.getByText("2,800.0")).toBeTruthy();
    expect(screen.getByText("4.6000")).toBeTruthy();
    // Market 格对齐官方（SIGLA-992）：perps 只印币名、HIP-3 保留 dex 前缀，spot 仍 BASE/QUOTE
    expect(columnTexts(1)).toEqual(["ETH", "HYPE/USDC", "xyz:NVDA"]);
    cleanup();

    const trailing = new HistoricalOrder({
      oid: 7,
      coin: "ETH",
      side: "sell",
      limitPrice: "2800",
      size: "0.4257",
      originalSize: "0.4257",
      timestamp: 1,
      orderType: "Trailing Stop Market",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      status: "canceled",
      statusTimestamp: 2,
    });
    const limit = new HistoricalOrder({
      oid: 8,
      coin: "ETH",
      side: "sell",
      limitPrice: "2800",
      size: "0.4257",
      originalSize: "0.4257",
      timestamp: 1,
      orderType: "Limit",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      status: "canceled",
      statusTimestamp: 1,
    });
    render(
      <AccountOrderHistoryTable
        rows={[trailing, limit].map((order) => ({
          ...identity("perps", "perp:ETH", "ETH-USDC"),
          type: "perps" as const,
          order,
          market: perpMarket,
        }))}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel(2)}
      />,
    );
    const [trailingCells, limitCells] = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      );
    // Type 列原样印官方字面量，trailing stop 印裸串「Trailing Stop」；它是市价单，Price 印 Market
    expect([trailingCells?.[1], trailingCells?.[7]]).toEqual(["Trailing Stop", "Market"]);
    expect([limitCells?.[1], limitCells?.[7]]).toEqual(["Limit", "2,800.0"]);
    expect([trailingCells?.[2], limitCells?.[2]]).toEqual(["ETH", "ETH"]);
  });
});
