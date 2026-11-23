// @vitest-environment jsdom
/**
 * 历史表的底部链接槽：链接（View All / Export）由宿主组好交进来（`AccountHistoryFooter`），
 * 表只管「有数据才出」——账户真没历史、或筛完零命中时都不出。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fundingEventFromDto, PerpMarket } from "@sigla/perps/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountFundingHistoryTable, AccountTradeHistoryTable } from "./AccountActivityTables";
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

const perpMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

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

const footer = <div data-testid="history-footer-stub" />;

describe("账户历史表的底部链接槽", () => {
  afterEach(cleanup);

  it("有数据时表格下方出底部链接", () => {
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
            side: "sell",
            marketKey: "perp:ETH",
            marketLabel: "ETH-USDC",
            id: event.key,
            event,
            market: perpMarket,
          },
        ]}
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        onOrderingChange={() => undefined}
        window={windowModel({ matchingCount: 1, totalCount: 1 })}
        footer={footer}
      />,
    );

    expect(screen.getByTestId("history-footer-stub")).toBeTruthy();
  });

  it.each([
    ["账户真实零历史", windowModel()],
    ["筛完零命中", windowModel({ totalCount: 3, hasActiveFilters: true })],
  ])("无数据（%s）时不出底部链接", (_label, model) => {
    render(
      <AccountTradeHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        onOrderingChange={() => undefined}
        window={model}
        footer={footer}
      />,
    );

    expect(screen.queryByTestId("history-footer-stub")).toBeNull();
  });
});

describe("Funding History 分页（Portfolio，SIGLA-1248）", () => {
  afterEach(cleanup);

  const rows = Array.from({ length: 60 }, (_, index) => {
    const event = fundingEventFromDto({
      coin: "ETH",
      time: index + 1,
      szi: "-0.1",
      usdc: "-0.0142",
      fundingRate: "0.0001",
    });
    return {
      type: "perps" as const,
      side: "sell" as const,
      marketKey: "perp:ETH",
      marketLabel: "ETH-USDC",
      id: event.key,
      event,
      market: perpMarket,
    };
  });

  function renderPaged(pageSize?: number) {
    render(
      <AccountFundingHistoryTable
        rows={rows}
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        onOrderingChange={() => undefined}
        window={windowModel({ matchingCount: 60, totalCount: 60 })}
        pageSize={pageSize}
      />,
    );
  }

  it("25 行/页：1-25 of 60，可翻到末页 51-60", () => {
    renderPaged(25);

    expect(screen.getByTestId("funding-pager-range").textContent).toBe("1-25 of 60");
    expect(screen.getAllByRole("row")).toHaveLength(26);
    fireEvent.click(screen.getByTestId("funding-pager-next"));
    fireEvent.click(screen.getByTestId("funding-pager-next"));
    expect(screen.getByTestId("funding-pager-range").textContent).toBe("51-60 of 60");
    expect(screen.getByTestId("funding-pager-next").hasAttribute("disabled")).toBe(true);
  });

  it("不配 pageSize（交易页）：不出分页器", () => {
    renderPaged();

    expect(screen.queryByTestId("funding-pager")).toBeNull();
  });
});
