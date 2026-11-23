// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { OutcomeHistoricalOrder, OutcomeMarket } from "@sigla/outcome/testing";
import { fundingEventFromDto, HistoricalOrder, PerpMarket } from "@sigla/perps/testing";
import type { AccountHistoricalOrderRow } from "@sigla/portfolio";
import { SpotHistoricalOrder, SpotMarket } from "@sigla/spot/testing";

import { cleanup, fireEvent, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountFundingHistoryTable, AccountOrderHistoryTable } from "./AccountActivityTables";
import type { AccountActivityWindowModel } from "./panel/accountActivityWindowModel";

const selectActivityMarket = vi.fn();
vi.mock("./useSelectActivityMarket", () => ({
  useSelectActivityMarket: () => selectActivityMarket,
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

const windowModel = (count: number): AccountActivityWindowModel => ({
  matchingCount: count,
  totalCount: count,
  hasActiveFilters: false,
  onClearFilters: () => undefined,
});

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
const outcomeMarket = new OutcomeMarket({
  outcomeId: 7,
  name: "Yes",
  questionName: "Election",
  quoteToken: "USDH",
  szDecimals: 2,
  minNotional: 10,
});

const baseOrder = {
  limitPrice: "100",
  size: "1",
  originalSize: "1",
  timestamp: 1,
  orderType: "Limit",
  status: "open",
  statusTimestamp: 1,
} as const;

const tpslLegs = [
  {
    kind: "takeProfit",
    execution: "market",
    triggerCondition: "Price above 12",
    triggerPrice: "12",
    limitPrice: "12",
    size: "1",
  },
  {
    kind: "stopLoss",
    execution: "market",
    triggerCondition: "Price below 6",
    triggerPrice: "6",
    limitPrice: "6",
    size: "1",
  },
] as const;

function perpRow(
  oid: number,
  overrides: Partial<ConstructorParameters<typeof HistoricalOrder>[0]> = {},
): AccountHistoricalOrderRow {
  return {
    type: "perps",
    side: "buy",
    marketKey: "perp:ETH",
    marketLabel: "ETH",
    order: new HistoricalOrder({
      ...baseOrder,
      oid,
      coin: "ETH",
      side: "buy",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      ...overrides,
    }),
    market: perpMarket,
  };
}

function renderOrderHistory(rows: AccountHistoricalOrderRow[]): void {
  render(
    <AccountOrderHistoryTable
      rows={rows}
      read={{ kind: "ready", rows: [] }}
      ordering={null}
      onOrderingChange={() => undefined}
      window={windowModel(rows.length)}
    />,
  );
}

describe("历史表 Market 切市场入口（SIGLA-1245）", () => {
  afterEach(() => {
    cleanup();
    selectActivityMarket.mockReset();
  });

  it("Order History perps 行：按钮 aria-label 为 Switch to，点击按 coin 切", () => {
    renderOrderHistory([perpRow(1)]);
    fireEvent.click(screen.getByRole("button", { name: "Switch to ETH" }));
    expect(selectActivityMarket).toHaveBeenCalledWith("ETH");
  });

  it("Order History spot 行按 wsCoin 切；outcome 行保持纯文本", () => {
    const spotRow: AccountHistoricalOrderRow = {
      type: "spot",
      side: "buy",
      marketKey: "spot:@1",
      marketLabel: "HYPE/USDC",
      order: new SpotHistoricalOrder({ ...baseOrder, oid: 2, coin: "@1", side: "buy" }),
      market: spotMarket,
    };
    const outcomeRow: AccountHistoricalOrderRow = {
      type: "outcomes",
      side: "buy",
      marketKey: "outcome:7",
      marketLabel: "Election · Yes",
      outcomeUnit: "Yes",
      order: new OutcomeHistoricalOrder({
        ...baseOrder,
        oid: 3,
        coin: outcomeMarket.yesCoin,
        side: "buy",
        limitPrice: "0.5",
      }),
      market: outcomeMarket,
    };
    renderOrderHistory([spotRow, outcomeRow]);

    const buttons = screen.getAllByRole("button", { name: /^Switch to / });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(selectActivityMarket).toHaveBeenCalledWith("@1");
    expect(screen.getByText("Election · Yes")).toBeTruthy();
  });

  it("Funding History：按钮不着涨跌色", () => {
    const event = fundingEventFromDto({
      coin: "ETH",
      time: 1,
      szi: "-0.1",
      usdc: "-0.0142",
      fundingRate: "0.0001",
    });
    render(
      <AccountFundingHistoryTable
        rows={[
          {
            type: "perps",
            side: "buy",
            marketKey: "perp:ETH",
            marketLabel: "ETH",
            id: event.key,
            event,
            market: perpMarket,
          },
        ]}
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        onOrderingChange={() => undefined}
        window={windowModel(1)}
      />,
    );
    const button = screen.getByRole("button", { name: "Switch to ETH" });
    expect(button.classList.contains("text-long")).toBe(false);
    expect(button.classList.contains("text-short")).toBe(false);
    fireEvent.click(button);
    expect(selectActivityMarket).toHaveBeenCalledWith("ETH");
  });
});

describe("Order History TP/SL 列（SIGLA-1245）", () => {
  afterEach(cleanup);

  it("仅带随单腿的 perps 行出 View；无腿 perps / spot / outcome 恒 `--`", () => {
    renderOrderHistory([
      perpRow(1, { attachedTpslLegs: tpslLegs }),
      perpRow(2),
      {
        type: "spot",
        side: "buy",
        marketKey: "spot:@1",
        marketLabel: "HYPE/USDC",
        order: new SpotHistoricalOrder({ ...baseOrder, oid: 3, coin: "@1", side: "buy" }),
        market: spotMarket,
      },
    ]);
    expect(screen.getAllByRole("button", { name: "View attached TP/SL" })).toHaveLength(1);
  });

  it("点 View 弹出该行的随单腿；同 oid 多状态行只开被点的那行", () => {
    renderOrderHistory([
      perpRow(1, { attachedTpslLegs: tpslLegs, status: "open", statusTimestamp: 1 }),
      perpRow(1, { attachedTpslLegs: tpslLegs.slice(0, 1), status: "filled", statusTimestamp: 2 }),
    ]);
    const views = screen.getAllByRole("button", { name: "View attached TP/SL" });
    expect(views).toHaveLength(2);

    fireEvent.click(views[1]!);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByTestId("attached-tpsl-leg")).toHaveLength(1);
  });
});
