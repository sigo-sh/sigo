// @vitest-environment jsdom
/**
 * 账户活动表包装层的空态收口（官方：表头无数据时也渲染，空态文案在表头下方，见
 * `docs/spikes/hl-account-panel-columns/FINDINGS.md`「tab」）；移动端卡片布局没有表头，空表只出空态块。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountActivityTable, type AccountActivityColumn } from "./AccountActivityTable";

let isMobile = false;
vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => isMobile }));

interface Row {
  readonly id: string;
}

const columns: AccountActivityColumn<Row>[] = [
  { id: "market", header: "Market", cell: (row) => row.id },
  { id: "size", header: "Size", cell: () => "1" },
];
const rowKey = (row: Row): string => row.id;
const emptyState = <div data-testid="table-empty">No data yet</div>;

describe("AccountActivityTable 空态", () => {
  afterEach(() => {
    cleanup();
    isMobile = false;
  });

  it("桌面端无数据：表头照常渲染，空态是表头下一行跨全列", () => {
    render(
      <AccountActivityTable<Row>
        getRowKey={rowKey}
        data={[]}
        columns={columns}
        emptyState={emptyState}
      />,
    );

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Market",
      "Size",
    ]);
    expect(screen.getByTestId("table-empty").closest("td")?.colSpan).toBe(2);
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("移动端无数据：只出空态块本身，不渲染卡片列表外壳（同改前提前返回的 DOM）", () => {
    isMobile = true;
    const { container } = render(
      <AccountActivityTable<Row>
        getRowKey={rowKey}
        data={[]}
        columns={columns}
        emptyState={emptyState}
      />,
    );

    expect(container.firstElementChild?.getAttribute("data-testid")).toBe("table-empty");
    expect(container.querySelector('[data-account-activity-align="table"]')).toBeNull();
  });

  it("移动端有数据：照常走卡片列表", () => {
    isMobile = true;
    render(
      <AccountActivityTable<Row>
        getRowKey={rowKey}
        data={[{ id: "ETH" }]}
        columns={columns}
        emptyState={emptyState}
      />,
    );

    expect(screen.queryByTestId("table-empty")).toBeNull();
    expect(screen.getByText("ETH")).toBeTruthy();
  });
});

describe("AccountActivityTable 卡片分支", () => {
  const cardColumns: AccountActivityColumn<Row>[] = [
    { id: "market", header: "Market", cardSummary: true, cell: (r) => r.id },
    { id: "size", header: "Size", cardSummary: true, cell: () => "1.5" },
    { id: "entry", header: "Entry", cell: () => "entry-value" },
    {
      id: "actions",
      header: <button type="button">Close All</button>,
      mobileHeader: "",
      cell: () => <button type="button">Market</button>,
    },
  ];
  const data = [{ id: "ETH" }, { id: "BTC" }];

  afterEach(() => {
    cleanup();
    isMobile = false;
    // @ts-expect-error 还原 jsdom 缺省（无 matchMedia）
    delete window.matchMedia;
  });

  function stubViewport(width: number) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(max-width: 1000px)" && width <= 1000,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  }

  it("视口 ≤1000px（uikit 移动判据不成立的 768–1000 档）走卡片，>1000px 仍是桌面表", () => {
    stubViewport(1000);
    const { unmount } = render(
      <AccountActivityTable<Row> getRowKey={rowKey} data={data} columns={cardColumns} />,
    );
    expect(screen.queryByRole("table")).toBeNull();
    unmount();

    stubViewport(1001);
    render(<AccountActivityTable<Row> getRowKey={rowKey} data={data} columns={cardColumns} />);
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("默认折叠只露关键列；单卡 chevron 与 Expand All 都能展开", () => {
    isMobile = true;
    render(<AccountActivityTable<Row> getRowKey={rowKey} data={data} columns={cardColumns} />);

    expect(screen.queryByText("entry-value")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Expand" })[0]!);
    expect(screen.getAllByText("entry-value")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Expand All" }));
    expect(screen.getAllByText("entry-value")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Collapse All" })).toBeTruthy();
  });

  it("批量动作只在工具条：单卡内不复制列头按钮", () => {
    isMobile = true;
    render(
      <AccountActivityTable<Row>
        getRowKey={rowKey}
        data={data}
        columns={cardColumns}
        cardToolbarActions={<button type="button">Close All</button>}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Expand All" }));

    const toolbar = screen.getByTestId("account-card-toolbar");
    expect(toolbar.textContent).toContain("Close All");
    expect(screen.getAllByRole("button", { name: "Close All" })).toHaveLength(1);
  });
});
