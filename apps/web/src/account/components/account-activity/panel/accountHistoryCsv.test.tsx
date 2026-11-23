// @vitest-environment jsdom
/**
 * 「Export as CSV」的内容口径（FINDINGS「导出」）：列同表头、值同表格显示文本。
 * 断言直接拿真表格渲染出来的表头 / 单元格文本装出期望 CSV——两处各拼一份才会漂，这里钉住同源。
 */
import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Fill, fundingEventFromDto, PerpMarket } from "@sigla/perps/testing";
import type { AccountFillRow, AccountFundingRow } from "@sigla/portfolio";
import { toCsv } from "@sigla/shared-kernel";
import { SpotFill, SpotMarket } from "@sigla/spot/testing";
import { downloadCsv } from "@sigla/uikit/lib/csv";

import { useLocaleStore } from "@/platform/i18n/localeStore";
import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountFundingHistoryTable, AccountTradeHistoryTable } from "../AccountActivityTables";
import {
  downloadHistoryCsv,
  fundingHistoryCsv,
  historyCsvFileName,
  tradeHistoryCsv,
} from "./accountHistoryCsv";

vi.mock("@sigla/uikit/lib/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/uikit/lib/csv")>()),
  downloadCsv: vi.fn(),
}));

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

const perpMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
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

const WINDOW = {
  matchingCount: 2,
  totalCount: 2,
  hasActiveFilters: false,
  onClearFilters: () => undefined,
};

function fillRows(): AccountFillRow[] {
  const perpFill = new Fill({
    oid: 1,
    tid: 1,
    coin: "ETH",
    side: "sell",
    price: "2694.5",
    size: "0.0742",
    timestamp: 1_791_160_218_000,
    fee: "0.19",
    closedPnl: "-0.19",
    hash: "0x1",
  });
  const spotFill = new SpotFill({
    oid: 2,
    tid: 2,
    coin: "@1",
    side: "buy",
    price: "4.6252",
    size: "3",
    timestamp: 1_791_160_000_000,
    crossed: false,
    fee: "0.0021",
    feeToken: "HYPE",
    closedPnl: "0",
    hash: "0x2",
  });
  return [
    {
      type: "perps",
      side: "sell",
      marketKey: "perp:ETH",
      marketLabel: "ETH-USDC",
      role: perpFill.role,
      fill: perpFill,
      market: perpMarket,
    },
    {
      type: "spot",
      side: "buy",
      marketKey: "spot:@1",
      marketLabel: "HYPE/USDC",
      role: spotFill.role,
      fill: spotFill,
      market: spotMarket,
    },
  ];
}

function fundingRows(): AccountFundingRow[] {
  const event = fundingEventFromDto({
    coin: "ETH",
    time: 1_791_244_800_000,
    szi: "0.0742",
    usdc: "-0.04",
    fundingRate: "-0.000198",
  });
  return [
    {
      type: "perps",
      side: "buy",
      marketKey: "perp:ETH",
      marketLabel: "ETH-USDC",
      id: event.key,
      event,
      market: perpMarket,
    },
  ];
}

/** 真表格上看到的：表头一行 + 每行各格文本。 */
function renderedTable(): { header: string[]; rows: string[][] } {
  const table = screen.getByRole("table");
  const header = within(table)
    .getAllByRole("columnheader")
    .map((cell) => cell.textContent ?? "");
  const rows = within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent ?? ""),
    );
  return { header, rows };
}

const locale = (): string => useLocaleStore.getState().lang;

describe("账户历史表 CSV 与表格同源", () => {
  afterEach(cleanup);

  it("Trade History：列同表头、每格同表格显示文本（时间 / 价格尾零 / 单位 / 4dp 费与盈亏）", () => {
    const rows = fillRows();
    render(
      <AccountTradeHistoryTable
        rows={rows}
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        onOrderingChange={() => undefined}
        window={WINDOW}
      />,
    );
    const table = renderedTable();

    expect(tradeHistoryCsv(rows, i18n, locale())).toBe(toCsv(table.header, table.rows));
    // Closed PNL 印净值（closedPnl − fee）。
    expect(table.rows[0]?.slice(1)).toEqual([
      "ETH",
      "Sell",
      "2,694.5",
      "0.0742 ETH",
      "199.93 USDC",
      "0.1900 USDC",
      "-0.3800 USDC",
    ]);
  });

  it("Funding History：列同表头、Payment 带 USDC 单位、Rate 带 %", () => {
    const rows = fundingRows();
    render(
      <AccountFundingHistoryTable
        rows={rows}
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        onOrderingChange={() => undefined}
        window={WINDOW}
      />,
    );
    const table = renderedTable();

    expect(fundingHistoryCsv(rows, i18n, locale())).toBe(toCsv(table.header, table.rows));
    expect(table.header).toEqual(["Time", "Market", "Size", "Side", "Payment", "Rate"]);
  });
});

describe("downloadHistoryCsv", () => {
  it("交给下载原语前在内容最前补 UTF-8 BOM（Excel 认 UTF-8，中文表头不乱码）", () => {
    downloadHistoryCsv("时间,市场\n1,2", "trade_history.csv");

    expect(vi.mocked(downloadCsv)).toHaveBeenCalledWith(
      "\uFEFF时间,市场\n1,2",
      "trade_history.csv",
    );
  });
});

describe("historyCsvFileName", () => {
  it("<prefix>_YYYYMMDD-HHmmss.csv，按设备本地时间补零", () => {
    expect(historyCsvFileName("trade_history", new Date(2026, 9, 5, 8, 3, 9))).toBe(
      "trade_history_20261005-080309.csv",
    );
    expect(historyCsvFileName("funding_history", new Date(2026, 11, 31, 23, 59, 59))).toBe(
      "funding_history_20261231-235959.csv",
    );
  });
});
