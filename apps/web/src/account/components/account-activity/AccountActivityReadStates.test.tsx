// @vitest-environment jsdom
/**
 * 账户活动表的读失败态（SIGLA-1229）。
 *
 * 判据：数据源失败时表不得停在永久骨架、也不得被说成「没有数据」：
 *   - error（无快照 + 终态失败）→ 表头照出，表头下是失败文案 + Retry；无骨架、无空态文案；
 *   - degraded（有旧行 + 刷新失败）→ 旧行保留，表上方非阻断提示 + Retry；
 *   - loading → 骨架（不变）；ready / unavailable → 既有呈现（不变）。
 * 读状态本身的归约在 `@sigla/portfolio`（`accountHistoryRead` / `useAccountPositionsRead` 专测），这里只钉渲染。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AccountHistoryRead } from "@sigla/portfolio";
import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";

import { cleanup, fireEvent, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import {
  AccountFundingHistoryTable,
  AccountOpenOrdersView,
  AccountOrderHistoryTable,
  AccountTradeHistoryTable,
} from "./AccountActivityTables";
import type { AccountActivityWindowModel } from "./panel/accountActivityWindowModel";
import { PositionsTable, type PositionsTableRow } from "./positions/PositionsTable";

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

const noop = (): void => undefined;
const EMPTY_WINDOW: AccountActivityWindowModel = {
  matchingCount: 0,
  totalCount: 0,
  hasActiveFilters: false,
  onClearFilters: noop,
};

function failedRead(
  kind: "error" | "degraded",
  retry: () => void = noop,
  isRetrying = false,
): AccountHistoryRead<never> {
  return kind === "error" ? { kind, retry, isRetrying } : { kind, rows: [], retry, isRetrying };
}

interface TableCase {
  readonly name: string;
  readonly prefix: string;
  readonly title: string;
  readonly degradedTitle: string;
  readonly emptyTestId: string;
  readonly renderTable: (read: AccountHistoryRead<never>) => void;
}

const TABLES: ReadonlyArray<TableCase> = [
  {
    name: "Open Orders",
    prefix: "orders",
    title: "Open orders unavailable",
    degradedTitle: "Open orders may be out of date",
    emptyTestId: "orders-empty",
    renderTable: (read) =>
      render(
        <AccountOpenOrdersView
          rows={[]}
          read={read}
          readOnly
          ordering={null}
          onOrderingChange={noop}
        />,
      ),
  },
  {
    name: "Trade History",
    prefix: "fills",
    title: "Trade history unavailable",
    degradedTitle: "Trade history may be out of date",
    emptyTestId: "fills-empty",
    renderTable: (read) =>
      render(
        <AccountTradeHistoryTable
          rows={[]}
          read={read}
          ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.tradeHistory}
          onOrderingChange={noop}
          window={EMPTY_WINDOW}
        />,
      ),
  },
  {
    name: "Funding History",
    prefix: "funding",
    title: "Funding history unavailable",
    degradedTitle: "Funding history may be out of date",
    emptyTestId: "funding-empty",
    renderTable: (read) =>
      render(
        <AccountFundingHistoryTable
          rows={[]}
          read={read}
          ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.fundingHistory}
          onOrderingChange={noop}
          window={EMPTY_WINDOW}
        />,
      ),
  },
  {
    name: "Order History",
    prefix: "ohist",
    title: "Order history unavailable",
    degradedTitle: "Order history may be out of date",
    emptyTestId: "ohist-empty",
    renderTable: (read) =>
      render(
        <AccountOrderHistoryTable
          rows={[]}
          read={read}
          ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.orderHistory}
          onOrderingChange={noop}
          window={EMPTY_WINDOW}
        />,
      ),
  },
];

afterEach(cleanup);

describe.each(TABLES)("$name 读失败态（SIGLA-1229）", (table) => {
  it("error：表头下失败文案 + Retry，不是骨架也不是空态", () => {
    const retry = vi.fn();
    table.renderTable(failedRead("error", retry));

    expect(screen.queryByTestId(`${table.prefix}-loading`)).toBeNull();
    expect(screen.queryByTestId(table.emptyTestId)).toBeNull();
    expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(0);

    const notice = screen.getByTestId(`${table.prefix}-error`);
    expect(within(notice).getByText(table.title)).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("error 重试中：Retry 置灰（单飞）", () => {
    table.renderTable(failedRead("error", noop, true));
    const button = within(screen.getByTestId(`${table.prefix}-error`)).getByRole("button", {
      name: "Retry",
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("degraded：表照常出，上方非阻断提示 + Retry", () => {
    const retry = vi.fn();
    table.renderTable(failedRead("degraded", retry));

    expect(screen.queryByTestId(`${table.prefix}-loading`)).toBeNull();
    expect(screen.queryByTestId(`${table.prefix}-error`)).toBeNull();
    const notice = screen.getByTestId(`${table.prefix}-degraded`);
    expect(within(notice).getByText(table.degradedTitle)).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("ready 零行：仍是真实空态，不出失败提示", () => {
    table.renderTable({ kind: "ready", rows: [] });
    expect(screen.getByTestId(table.emptyTestId)).toBeTruthy();
    expect(screen.queryByTestId(`${table.prefix}-error`)).toBeNull();
    expect(screen.queryByTestId(`${table.prefix}-degraded`)).toBeNull();
  });

  it("unavailable（未登录）：呈现不变，不给无效 Retry", () => {
    table.renderTable({ kind: "unavailable" });
    expect(screen.getByTestId(table.emptyTestId)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("Positions 读失败态（SIGLA-1229）", () => {
  const row = { position: { coin: "SOL" } } as unknown as PositionsTableRow;
  const columns = [
    {
      id: "coin",
      header: "Coin",
      cell: (r: PositionsTableRow) => r.position.coin,
    },
  ];
  const renderPositions = (read: AccountHistoryRead<never>, rows: PositionsTableRow[] = []) =>
    render(<PositionsTable rows={rows} columns={columns} read={read} filteredEmpty={undefined} />);

  it("error：失败文案 + Retry；不出骨架，也不说 No open positions", () => {
    const retry = vi.fn();
    renderPositions(failedRead("error", retry));

    expect(screen.queryByTestId("positions-loading")).toBeNull();
    expect(screen.queryByTestId("positions-empty")).toBeNull();
    expect(screen.queryByText("No open positions")).toBeNull();
    const notice = screen.getByTestId("positions-error");
    expect(within(notice).getByText("Positions unavailable")).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("degraded：旧行保留 + 提示 + Retry，不清空", () => {
    renderPositions(failedRead("degraded"), [row]);

    expect(screen.getByText("SOL")).toBeTruthy();
    expect(screen.getByTestId("positions-degraded")).toBeTruthy();
  });

  it("loading：骨架（不变）", () => {
    renderPositions({ kind: "loading" });
    expect(screen.getByTestId("positions-loading")).toBeTruthy();
  });

  it("ready 零行：真实空态 No open positions", () => {
    renderPositions({ kind: "ready", rows: [] });
    expect(screen.getByText("No open positions")).toBeTruthy();
  });
});
