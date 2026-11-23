// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OutcomeHistoricalOrder, OutcomeMarket } from "@sigla/outcome/testing";
import { Fill, fundingEventFromDto, HistoricalOrder, PerpMarket } from "@sigla/perps/testing";
import type {
  AccountFillRow,
  AccountHistoricalOrderRow,
  AccountOpenOrderRow,
} from "@sigla/portfolio";
import { SpotFill, SpotHistoricalOrder, SpotMarket } from "@sigla/spot/testing";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import { act, cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { ForeignAccountScope } from "../../balance-privacy/ForeignAccountScope";
import {
  AccountFundingHistoryTable,
  AccountOpenOrdersView,
  AccountOrderHistoryTable,
  AccountTradeHistoryTable,
} from "./AccountActivityTables";
import type { AccountActivityWindowModel } from "./panel/accountActivityWindowModel";

/** 无筛选、无截断的窗口模型：既有断言只关心表格本体，窗口反馈另有专门用例。 */
function windowModel(
  overrides: Partial<AccountActivityWindowModel> = {},
): AccountActivityWindowModel {
  return {
    matchingCount: 0,
    totalCount: 0,
    hasActiveFilters: false,
    onClearFilters: () => undefined,
    ...overrides,
  };
}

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

// Open Orders 合表与撤单按钮都换成桩：这里只验分派（交互 / 只读）与 Cancel All 注入末列表头。
vi.mock("./open-orders/AccountCancelAllOrdersButton", () => ({
  AccountCancelAllOrdersButton: ({ rows }: { readonly rows: ReadonlyArray<unknown> }) => (
    <span data-testid="cancel-all-stub">{rows.length}</span>
  ),
}));
vi.mock("./open-orders/OpenOrdersView", () => ({
  OpenOrdersView: ({
    rows,
    cancelAllHeader,
  }: {
    readonly rows: ReadonlyArray<unknown>;
    readonly cancelAllHeader?: ReactNode;
  }) => (
    <div data-testid="orders-stub" data-rows={rows.length}>
      {cancelAllHeader}
    </div>
  ),
  ReadOnlyOpenOrdersView: ({ rows }: { readonly rows: ReadonlyArray<unknown> }) => (
    <div data-testid="read-only-orders-stub" data-rows={rows.length} />
  ),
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
  szDecimals: 1,
  minNotional: 10,
});

function identity(type: "perps" | "spot" | "outcomes", marketKey: string, marketLabel: string) {
  return { type, side: "buy" as const, marketKey, marketLabel };
}

describe("AccountActivityTables 展示契约", () => {
  afterEach(cleanup);

  it("Trade History 为三类市场追加真实 base/quote/fee 单位，单位前恰有一个空格", () => {
    const perpFill = new Fill({
      oid: 1,
      tid: 1,
      coin: "ETH",
      side: "buy",
      price: "100",
      size: "0.1",
      timestamp: 3,
      fee: "0.01",
      closedPnl: "1",
      hash: "0x1",
    });
    const spotFill = new SpotFill({
      oid: 2,
      tid: 2,
      coin: "@1",
      side: "buy",
      price: "10",
      size: "2",
      timestamp: 2,
      crossed: false,
      fee: "0.02",
      feeToken: "USDC",
      closedPnl: "0",
      hash: "0x2",
    });
    const rows: AccountFillRow[] = [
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
    ];
    render(
      <AccountTradeHistoryTable
        rows={rows}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({
          matchingCount: rows.length,
          totalCount: rows.length,
        })}
      />,
    );

    const table = screen.getByRole("table");
    // 表头同官方（交易页与 vault 页一致，无 Role 列）；Time 链到该成交的 explorer tx。
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Time", "Market", "Direction", "Price", "Size", "Trade Value", "Fee", "Closed PNL"]);
    expect(
      within(table)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "https://app.hyperliquid.xyz/explorer/tx/0x1",
      "https://app.hyperliquid.xyz/explorer/tx/0x2",
    ]);
    expect(within(table).getByText("0.1000 ETH")).toBeTruthy();
    expect(within(table).getByText("10.00 USDC")).toBeTruthy();
    expect(within(table).getByText("2.00 HYPE")).toBeTruthy();
    expect(within(table).getByText("0.0200 USDC")).toBeTruthy();
  });

  it("Funding History 表头同官方（Market / Side），按多空与收付着色，并显示带 coin 与 USDC 的单位", () => {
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
            ...identity("perps", "perp:ETH", "ETH-USDC"),
            type: "perps",
            id: event.key,
            event,
            market: perpMarket,
          },
        ]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: 1, totalCount: 1 })}
      />,
    );
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Time",
      "Market",
      "Size",
      "Side",
      "Payment",
      "Rate",
    ]);
    expect(screen.getByText("Short").classList.contains("text-short")).toBe(true);
    expect(screen.getByText("0.1000 ETH")).toBeTruthy();
    expect(screen.getByText("-0.0142 USDC").classList.contains("text-short")).toBe(true);
  });

  it("Order History 区分 perp Reduce Only 与 spot/outcome 不适用，并统一 ASCII 占位符", () => {
    const perpOrder = new HistoricalOrder({
      oid: 1,
      coin: "ETH",
      side: "buy",
      limitPrice: "100",
      size: "1",
      originalSize: "1",
      timestamp: 1,
      orderType: "Limit",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      status: "open",
      statusTimestamp: 3,
    });
    const spotOrder = new SpotHistoricalOrder({
      oid: 2,
      coin: "@1",
      side: "buy",
      limitPrice: "10",
      size: "0",
      originalSize: "2",
      timestamp: 1,
      orderType: "Limit",
      status: "filled",
      statusTimestamp: 2,
    });
    const outcomeOrder = new OutcomeHistoricalOrder({
      oid: 3,
      coin: outcomeMarket.yesCoin,
      side: "buy",
      limitPrice: "0.5",
      size: "1",
      originalSize: "1",
      timestamp: 1,
      orderType: "Limit",
      status: "open",
      statusTimestamp: 1,
    });
    const rows: AccountHistoricalOrderRow[] = [
      {
        ...identity("perps", "perp:ETH", "ETH-USDC"),
        type: "perps",
        order: perpOrder,
        market: perpMarket,
      },
      {
        ...identity("spot", "spot:@1", "HYPE/USDC"),
        type: "spot",
        order: spotOrder,
        market: spotMarket,
      },
      {
        ...identity("outcomes", "outcome:7", "Election · Yes"),
        type: "outcomes",
        order: outcomeOrder,
        market: outcomeMarket,
        outcomeUnit: "Yes",
      },
    ];
    render(
      <AccountOrderHistoryTable
        rows={rows}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({
          matchingCount: rows.length,
          totalCount: rows.length,
        })}
      />,
    );

    expect(screen.getByRole("columnheader", { name: "Reduce Only" })).toBeTruthy();
    expect(
      screen.getAllByTestId("account-ohist-reduce-only").map((cell) => cell.textContent),
    ).toEqual(["No", "--", "--"]);
    expect(screen.getAllByTestId("account-ohist-size")[1]?.textContent).toBe("--");
    expect(screen.getAllByTestId("account-ohist-value")[1]?.textContent).toBe("--");
    expect(screen.getAllByTestId("account-ohist-value")[2]?.textContent).toBe("0.50 USDH");
    expect(screen.queryByText("—")).toBeNull();
  });

  it("仓位级 TP/SL Size 印 `--`（官方现行口径，SIGLA-1244），且不可计算 Order Value 为 --", () => {
    const order = new HistoricalOrder({
      oid: 4,
      coin: "ETH",
      side: "sell",
      limitPrice: "100",
      size: "0",
      originalSize: "0",
      timestamp: 1,
      orderType: "Take Profit Market",
      reduceOnly: true,
      triggerCondition: "Price above 100",
      triggerPrice: "100",
      tif: "Gtc",
      isPositionTpsl: true,
      status: "open",
      statusTimestamp: 1,
    });
    render(
      <AccountOrderHistoryTable
        rows={[
          {
            ...identity("perps", "perp:ETH", "ETH-USDC"),
            type: "perps",
            order,
            market: perpMarket,
          },
        ]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: 1, totalCount: 1 })}
      />,
    );
    expect(screen.getByTestId("account-ohist-size").textContent).toBe("--");
    expect(screen.getByTestId("account-ohist-value").textContent).toBe("--");
  });

  it("普通成交后 size 为零只显示缺失槽位，不误显示 Close Position", () => {
    const order = new HistoricalOrder({
      oid: 5,
      coin: "ETH",
      side: "buy",
      limitPrice: "100",
      size: "0",
      originalSize: "1",
      timestamp: 1,
      orderType: "Limit",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      status: "filled",
      statusTimestamp: 1,
    });
    render(
      <AccountOrderHistoryTable
        rows={[
          {
            ...identity("perps", "perp:ETH", "ETH-USDC"),
            type: "perps",
            order,
            market: perpMarket,
          },
        ]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: 1, totalCount: 1 })}
      />,
    );
    expect(screen.getByTestId("account-ohist-size").textContent).toBe("--");
    expect(screen.queryByText("Close Position")).toBeNull();
  });

  it("触发市价单有剩余量的行 Order Value 印 Market，触发限价单仍为 size × limit（SIGLA-1118）", () => {
    const triggerOrder = (oid: number, orderType: string) =>
      new HistoricalOrder({
        oid,
        coin: "ETH",
        side: "buy",
        limitPrice: "120",
        size: "0.11",
        originalSize: "0.11",
        timestamp: 1,
        orderType,
        reduceOnly: false,
        triggerCondition: "Price above 116.43",
        triggerPrice: "116.43",
        tif: "Gtc",
        isPositionTpsl: false,
        status: "triggered",
        statusTimestamp: 1,
      });
    render(
      <AccountOrderHistoryTable
        rows={["Stop Market", "Take Market", "Stop Limit"].map((orderType, index) => ({
          ...identity("perps", "perp:ETH", "ETH-USDC"),
          type: "perps" as const,
          order: triggerOrder(10 + index, orderType),
          market: perpMarket,
        }))}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: 3, totalCount: 3 })}
      />,
    );
    expect(screen.getAllByTestId("account-ohist-value").map((cell) => cell.textContent)).toEqual([
      "Market",
      "Market",
      "13.20 USDC",
    ]);
  });

  it("Status 列只出官方主状态：细分拒因同 status 三来源同文案，带原因行有下划线 tooltip 触发器（SIGLA-1243）", () => {
    const perp = (oid: number, status: string) => ({
      ...identity("perps", "perp:ETH", "ETH-USDC"),
      type: "perps" as const,
      market: perpMarket,
      order: new HistoricalOrder({
        oid,
        coin: "ETH",
        side: "buy",
        limitPrice: "100",
        size: "0",
        originalSize: "1",
        timestamp: 1,
        orderType: "Limit",
        reduceOnly: false,
        triggerCondition: "N/A",
        triggerPrice: "0",
        tif: "Gtc",
        isPositionTpsl: false,
        status,
        statusTimestamp: 1,
      }),
    });
    const spot = (oid: number, status: string) => ({
      ...identity("spot", "spot:@1", "HYPE/USDC"),
      type: "spot" as const,
      market: spotMarket,
      order: new SpotHistoricalOrder({
        oid,
        coin: "@1",
        side: "buy",
        limitPrice: "10",
        size: "0",
        originalSize: "2",
        timestamp: 1,
        orderType: "Limit",
        status,
        statusTimestamp: 1,
      }),
    });
    const outcome = (oid: number, status: string) => ({
      ...identity("outcomes", "outcome:7", "Election · Yes"),
      type: "outcomes" as const,
      market: outcomeMarket,
      outcomeUnit: "Yes",
      order: new OutcomeHistoricalOrder({
        oid,
        coin: outcomeMarket.yesCoin,
        side: "buy",
        limitPrice: "0.5",
        size: "0",
        originalSize: "1",
        timestamp: 1,
        orderType: "Limit",
        status,
        statusTimestamp: 1,
      }),
    });
    const rows: AccountHistoricalOrderRow[] = [
      perp(1, "badAloPxRejected"),
      spot(2, "badAloPxRejected"),
      outcome(3, "minTradeNtlRejected"),
      perp(4, "marginCanceled"),
      perp(5, "triggered"),
      perp(6, "canceled"),
    ];
    render(
      <AccountOrderHistoryTable
        rows={rows}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: rows.length, totalCount: rows.length })}
      />,
    );
    const cells = screen.getAllByTestId("ohist-status");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "Rejected",
      "Rejected",
      "Rejected",
      "Margin Canceled",
      "Triggered",
      "Canceled",
    ]);
    // 带原因 → 下划线触发器；裸 triggered / canceled 官方无 tooltip
    expect(cells.map((cell) => cell.querySelector(".cursor-help") !== null)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

// 统一 30 行窗口的反馈（SIGLA-517）：「筛完零命中」与「账户真实零历史」是两种不同的反馈。
describe("账户历史表的窗口与筛选反馈", () => {
  afterEach(cleanup);

  it("筛完零命中给出清除入口，且与真实空历史是两条不同文案", () => {
    const onClearFilters = vi.fn();
    render(
      <AccountTradeHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({
          matchingCount: 0,
          totalCount: 12,
          hasActiveFilters: true,
          onClearFilters,
        })}
      />,
    );

    expect(screen.queryByTestId("fills-empty")).toBeNull();
    expect(screen.getByTestId("fills-filtered-empty").textContent).toContain(
      "No records match your filters",
    );
    screen.getByRole("button", { name: "Clear filters" }).click();
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("账户真实零历史仍是原来的空态，不给清除入口", () => {
    render(
      <AccountTradeHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ hasActiveFilters: true, totalCount: 0 })}
      />,
    );

    expect(screen.getByTestId("fills-empty").textContent).toBe("No trades yet");
    expect(screen.queryByTestId("fills-filtered-empty")).toBeNull();
  });
});

describe("AccountOpenOrdersView 合表与 Cancel All 摆位", () => {
  afterEach(cleanup);

  function openOrderRow(type: AccountOpenOrderRow["type"]): AccountOpenOrderRow {
    // 合表是桩，行只需带判别字段；其余字段不参与本用例。
    return { type, side: "buy", marketKey: type, marketLabel: type } as AccountOpenOrderRow;
  }

  it("三类行进同一张表，Cancel All 只在末列表头出现一次、撤全部可见行（跨市场）", () => {
    render(
      <AccountOpenOrdersView
        rows={[openOrderRow("spot"), openOrderRow("perps"), openOrderRow("outcomes")]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
      />,
    );

    const table = screen.getByTestId("orders-stub");
    expect(table.dataset["rows"]).toBe("3");
    expect(screen.getAllByTestId("cancel-all-stub")).toHaveLength(1);
    expect(within(table).getByTestId("cancel-all-stub").textContent).toBe("3");
  });

  it("只读视角走只读表，不挂 Cancel All", () => {
    render(
      <AccountOpenOrdersView
        rows={[openOrderRow("perps"), openOrderRow("spot")]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        readOnly
      />,
    );

    expect(screen.getByTestId("read-only-orders-stub").dataset["rows"]).toBe("2");
    expect(screen.queryByTestId("orders-stub")).toBeNull();
    expect(screen.queryByTestId("cancel-all-stub")).toBeNull();
  });

  it("初次取数 isLoading 且无行 → loading 占位（非空态）", () => {
    render(
      <AccountOpenOrdersView
        rows={[]}
        read={{ kind: "loading" }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
      />,
    );

    expect(screen.getByTestId("orders-loading")).toBeTruthy();
    expect(screen.queryByTestId("orders-empty")).toBeNull();
  });

  it("无挂单时照常交给合表（表头 + 表内空态，见 OpenOrdersView.test），Cancel All 仍在末列表头", () => {
    render(
      <AccountOpenOrdersView
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
      />,
    );

    expect(screen.getByTestId("orders-stub").dataset["rows"]).toBe("0");
    expect(screen.getByTestId("cancel-all-stub").textContent).toBe("0");
  });
});

describe("Hide Balances（ADR-0137 / SIGLA-1036）：历史表金额列打码", () => {
  afterEach(() => {
    cleanup();
    act(() => setHideBalances(false));
  });

  function lossFillRow(): AccountFillRow {
    const fill = new Fill({
      oid: 1,
      tid: 1,
      coin: "ETH",
      side: "sell",
      price: "100",
      size: "0.1",
      timestamp: 3,
      fee: "0.01",
      closedPnl: "-1",
      hash: "0x1",
    });
    return {
      ...identity("perps", "perp:ETH", "ETH-USDC"),
      type: "perps",
      role: fill.role,
      fill,
      market: perpMarket,
    };
  }

  function renderTradeHistory(): HTMLElement {
    render(
      <AccountTradeHistoryTable
        rows={[lossFillRow()]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: 1, totalCount: 1 })}
      />,
    );
    return screen.getAllByRole("row")[1]!;
  }

  function fundingRow() {
    const event = fundingEventFromDto({
      coin: "ETH",
      time: 1,
      szi: "-0.1",
      usdc: "-0.0142",
      fundingRate: "0.0001",
    });
    return {
      ...identity("perps", "perp:ETH", "ETH-USDC"),
      type: "perps" as const,
      id: event.key,
      event,
      market: perpMarket,
    };
  }

  function renderFundingHistory(): HTMLElement {
    render(
      <AccountFundingHistoryTable
        rows={[fundingRow()]}
        read={{ kind: "ready", rows: [] }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
        window={windowModel({ matchingCount: 1, totalCount: 1 })}
      />,
    );
    return screen.getAllByRole("row")[1]!;
  }

  const cellTexts = (row: HTMLElement): string[] =>
    within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent ?? "");

  it("Trade History：关时原样；开时 Trade Value / Fee / Closed PNL 打码且去涨跌色，价格与数量不遮", () => {
    const off = cellTexts(renderTradeHistory());
    expect(off.slice(3)).toEqual([
      "100.00",
      "0.1000 ETH",
      "10.00 USDC",
      "0.0100 USDC",
      "-1.0100 USDC",
    ]);
    cleanup();

    act(() => setHideBalances(true));
    const row = renderTradeHistory();
    expect(cellTexts(row).slice(3)).toEqual([
      "100.00",
      "0.1000 ETH",
      BALANCE_MASK,
      BALANCE_MASK,
      BALANCE_MASK,
    ]);
    expect(within(row).getAllByRole("cell")[7]!.className).not.toMatch(/text-(long|short)/);
  });

  it("Funding History：开时 Payment 打码且去涨跌色，Size / Rate 不遮", () => {
    act(() => setHideBalances(true));
    const row = renderFundingHistory();
    const cells = within(row).getAllByRole("cell");
    expect(cells[2]!.textContent).toBe("0.1000 ETH");
    expect(cells[4]!.textContent).toBe(BALANCE_MASK);
    expect(cells[4]!.className).not.toMatch(/text-(long|short)/);
    expect(cells[5]!.textContent).toBe("0.0100%");
  });

  it("ForeignAccountScope（vault 等他人账户）内不打码", () => {
    act(() => setHideBalances(true));
    render(
      <ForeignAccountScope>
        <AccountTradeHistoryTable
          rows={[lossFillRow()]}
          read={{ kind: "ready", rows: [] }}
          ordering={ordering}
          onOrderingChange={onOrderingChange}
          window={windowModel({ matchingCount: 1, totalCount: 1 })}
        />
      </ForeignAccountScope>,
    );
    expect(screen.queryByText(BALANCE_MASK)).toBeNull();
    expect(screen.getByText("-1.0100 USDC")).toBeTruthy();
  });
});
