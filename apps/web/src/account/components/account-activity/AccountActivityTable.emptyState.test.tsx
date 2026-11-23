// @vitest-environment jsdom
/**
 * 「已加载、无数据」时各表照常出表头（官方，见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`
 * 「tab」）：列头、排序箭头与默认排序高亮都在，空态文案在表头下跨全列；「筛完零命中」与未连钱包同理。
 * 加载中仍是骨架（不出表头）。各表空态都经 `AccountActivityTable` 的 `emptyState` 一处收口。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";

import { cleanup, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import {
  AccountFundingHistoryTable,
  AccountOrderHistoryTable,
  AccountTradeHistoryTable,
} from "./AccountActivityTables";
import { ReadOnlyOpenOrdersView } from "./open-orders/OpenOrdersView";
import type { AccountActivityWindowModel } from "./panel/accountActivityWindowModel";
import { BalancesView } from "./spot/BalancesView";
import { tokenLookupFor } from "./spot/balancesViewTokens.fixture";
import { render } from "./spot/spotRuntimeScope.fixture";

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

/** 空态所在的那一格：表头下唯一的表体行、跨全列。 */
function emptyCellOf(testId: string): HTMLTableCellElement | null {
  return screen.getByTestId(testId).closest("td");
}

const noop = (): void => undefined;

describe("空表照常出表头", () => {
  afterEach(cleanup);

  it("Trade History：8 列表头 + 默认排序（Time 降序）高亮，空态在表头下跨 8 列", () => {
    render(
      <AccountTradeHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.tradeHistory}
        onOrderingChange={noop}
        window={windowModel()}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
    expect(screen.getByTestId("sort-time").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
    expect(screen.getByTestId("fills-empty").textContent).toBe("No trades yet");
    expect(emptyCellOf("fills-empty")?.colSpan).toBe(8);
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("筛完零命中同样出表头，清除入口在表头下", () => {
    const onClearFilters = vi.fn();
    render(
      <AccountTradeHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.tradeHistory}
        onOrderingChange={noop}
        window={windowModel({ totalCount: 5, hasActiveFilters: true, onClearFilters })}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
    expect(emptyCellOf("fills-filtered-empty")?.colSpan).toBe(8);
    within(screen.getByTestId("fills-filtered-empty"))
      .getByRole("button", { name: "Clear filters" })
      .click();
    expect(onClearFilters).toHaveBeenCalledOnce();
  });

  it("Funding History：6 列表头，空态跨 6 列", () => {
    render(
      <AccountFundingHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.fundingHistory}
        onOrderingChange={noop}
        window={windowModel()}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(6);
    expect(emptyCellOf("funding-empty")?.colSpan).toBe(6);
  });

  it("Order History：13 列表头，空态跨 13 列", () => {
    render(
      <AccountOrderHistoryTable
        rows={[]}
        read={{ kind: "ready", rows: [] }}
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.orderHistory}
        onOrderingChange={noop}
        window={windowModel()}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(13);
    expect(emptyCellOf("ohist-empty")?.colSpan).toBe(13);
  });

  it("加载中仍是骨架，不出表头", () => {
    render(
      <AccountTradeHistoryTable
        rows={[]}
        read={{ kind: "loading" }}
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.tradeHistory}
        onOrderingChange={noop}
        window={windowModel()}
      />,
    );

    expect(screen.getByTestId("fills-loading")).toBeTruthy();
    expect(screen.queryByRole("columnheader")).toBeNull();
  });

  it("只读 Open Orders：11 列表头（无 Cancel 列），空态跨 11 列，除排序外无按钮", () => {
    render(
      <ReadOnlyOpenOrdersView
        read={{ kind: "ready", rows: [] }}
        rows={[]}
        ordering={null}
        onOrderingChange={noop}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(11);
    expect(emptyCellOf("orders-empty")?.colSpan).toBe(11);
    expect(
      screen
        .queryAllByRole("button")
        .filter((button) => !button.dataset["testid"]?.startsWith("sort-")),
    ).toEqual([]);
  });

  it("Balances：无余额时 9 列表头，空态跨 9 列", () => {
    render(
      <BalancesView
        hideSmall={false}
        address="0x0000000000000000000000000000000000000001"
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.balances}
        onOrderingChange={noop}
        spotData={{ balances: [], getMarkPx: () => null, tokens: tokenLookupFor([]) }}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(9);
    expect(screen.getByTestId("balances-empty").textContent).toBe("No balances yet");
    expect(emptyCellOf("balances-empty")?.colSpan).toBe(9);
  });

  it("Balances：未连钱包时同样出表头，Log in 文案在表头下", () => {
    render(
      <BalancesView
        hideSmall={false}
        address={undefined}
        ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.balances}
        onOrderingChange={noop}
        spotData={{ balances: [], getMarkPx: () => null, tokens: tokenLookupFor([]) }}
      />,
    );

    expect(screen.getAllByRole("columnheader")).toHaveLength(9);
    expect(screen.getByTestId("balances-disconnected").textContent).toBe("Log in to view balances");
    expect(emptyCellOf("balances-disconnected")?.colSpan).toBe(9);
  });
});
