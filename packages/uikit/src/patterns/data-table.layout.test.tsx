import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  type DataTableColumn,
} from "./data-table";

const viewport = vi.hoisted(() => ({ isMobile: false }));
vi.mock("../hooks/use-mobile", () => ({ useIsMobile: () => viewport.isMobile }));

interface Row {
  coin: string;
  px: string;
  pnl: string;
  size: string;
}
const ROWS: Row[] = [
  { coin: "BTC", px: "97k", pnl: "+1", size: "2" },
  { coin: "ETH", px: "3k", pnl: "-1", size: "5" },
];
const COLUMNS: DataTableColumn<Row>[] = [
  {
    id: "coin",
    header: "Market",
    cell: (r) => r.coin,
    cellProps: (r) => ({ "data-testid": `coin-${r.coin}` }),
  },
  { id: "px", header: "Price", mobileHeader: "Px", cell: (r) => r.px },
  { id: "pnl", header: "PNL", cell: (r) => r.pnl },
  { id: "size", header: "Size", cell: (r) => r.size },
];

beforeEach(() => {
  viewport.isMobile = false;
});

describe("DataTable 排序入口", () => {
  it("headerProps 落在 <th> 上，点击与 aria-sort 生效", () => {
    const onSort = vi.fn();
    const columns: DataTableColumn<Row>[] = [
      {
        ...COLUMNS[0]!,
        headerProps: { "aria-sort": "ascending", className: "cursor-pointer", onClick: onSort },
      },
    ];
    render(<DataTable columns={columns} data={ROWS} getRowKey={(r) => r.coin} />);
    const th = screen.getByRole("columnheader", { name: "Market" });
    expect(th.getAttribute("aria-sort")).toBe("ascending");
    expect(th.className).toContain("cursor-pointer");
    fireEvent.click(th);
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("cellProps 落在 <td> 上，getRowProps / rowClassName 落在 <tr> 上", () => {
    render(
      <DataTable
        columns={COLUMNS}
        data={ROWS}
        getRowKey={(r) => r.coin}
        getRowProps={(r) => ({ "data-row": r.coin }) as never}
        rowClassName={(r) => (r.coin === "ETH" ? "is-eth" : "")}
      />,
    );
    expect(screen.getByTestId("coin-BTC").tagName).toBe("TD");
    const ethRow = screen.getByText("ETH").closest("tr");
    expect(ethRow?.getAttribute("data-row")).toBe("ETH");
    expect(ethRow?.className).toContain("is-eth");
  });
});

describe("DataTable 卡片布局", () => {
  it("窄屏自动切卡片：行是 <dl>，标签取 mobileHeader，缺省回退 header", () => {
    viewport.isMobile = true;
    render(<DataTable columns={COLUMNS} data={ROWS} getRowKey={(r) => r.coin} />);
    expect(screen.queryByRole("table")).toBeNull();
    const card = screen.getByTestId("coin-BTC").closest("dl")!;
    expect(within(card).getByText("Px")).toBeTruthy();
    expect(within(card).getByText("PNL")).toBeTruthy();
    expect(within(card).queryByText("Price")).toBeNull();
  });

  it("layout 显式传入时覆盖 useIsMobile", () => {
    viewport.isMobile = false;
    render(<DataTable layout="card" columns={COLUMNS} data={ROWS} getRowKey={(r) => r.coin} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByText("BTC")).toHaveLength(1);
  });

  it("getRowProps 的 currentTarget 在桌面是 TR、卡片是 DL", () => {
    const tags: string[] = [];
    const onClick = (e: React.MouseEvent<HTMLElement>) => tags.push(e.currentTarget.tagName);
    for (const layout of ["table", "card"] as const) {
      const { unmount } = render(
        <DataTable
          layout={layout}
          columns={COLUMNS}
          data={[ROWS[0]!]}
          getRowKey={(r) => r.coin}
          getRowProps={() => ({ "data-testid": "row", onClick })}
        />,
      );
      fireEvent.click(screen.getByTestId("row"));
      unmount();
    }
    expect(tags).toEqual(["TR", "DL"]);
  });

  it("cardCollapse：折叠只露 summary 列（缺省前 3 列），展开出其余并可触发 cardFooter", () => {
    const expanded = new Set<string>();
    const onToggle = vi.fn((k: React.Key) => void expanded.add(String(k)));
    const props = {
      layout: "card" as const,
      columns: COLUMNS,
      data: [ROWS[0]!],
      getRowKey: (r: Row) => r.coin,
      cardFooter: () => <span>row-footer</span>,
    };
    const collapse = (open: boolean) => ({
      isExpanded: () => open,
      onToggle,
      expandLabel: "Expand",
      collapseLabel: "Collapse",
    });
    const { rerender } = render(<DataTable {...props} cardCollapse={collapse(false)} />);
    expect(screen.queryByText("Size")).toBeNull();
    expect(screen.queryByText("row-footer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(onToggle).toHaveBeenCalledWith("BTC");
    rerender(<DataTable {...props} cardCollapse={collapse(true)} />);
    expect(screen.getByText("Size")).toBeTruthy();
    expect(screen.getByText("row-footer")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
  });

  it("cardSummary 标记的列优先于默认前 3 列", () => {
    const columns = COLUMNS.map((c) => (c.id === "size" ? { ...c, cardSummary: true } : c));
    render(
      <DataTable
        layout="card"
        columns={columns}
        data={[ROWS[0]!]}
        getRowKey={(r) => r.coin}
        cardCollapse={{
          isExpanded: () => false,
          onToggle: () => undefined,
          expandLabel: "Expand",
          collapseLabel: "Collapse",
        }}
      />,
    );
    expect(screen.getByText("Size")).toBeTruthy();
    expect(screen.queryByText("PNL")).toBeNull();
  });

  it("空数据：卡片态只出 emptyState；footer 两种布局都渲染", () => {
    render(
      <DataTable
        layout="card"
        columns={COLUMNS}
        data={[]}
        getRowKey={(r) => r.coin}
        emptyState={<p>nothing</p>}
        footer={<p>pager</p>}
      />,
    );
    expect(screen.getByText("nothing")).toBeTruthy();
    expect(screen.getByText("pager")).toBeTruthy();
  });
});

describe("DataTable 固定列", () => {
  it("桌面态 sticky 列用 <th> 渲染单元格，其余列表头降为 <td>", () => {
    const columns = COLUMNS.map((c) => (c.id === "coin" ? { ...c, sticky: true } : c));
    render(<DataTable columns={columns} data={ROWS} getRowKey={(r) => r.coin} />);
    expect(screen.getByTestId("coin-BTC").tagName).toBe("TH");
    expect(screen.getByRole("columnheader", { name: "Market" }).closest("thead")).not.toBeNull();
    expect(within(screen.getAllByRole("row")[0]!).getAllByRole("columnheader")).toHaveLength(1);
  });
});

describe("DataTable 排序按钮与 cardHeader", () => {
  it("DataTableSortButton 是按钮，图标带方向标记，点击回调", () => {
    const onSort = vi.fn();
    render(
      <>
        <DataTableSortButton direction="desc" onClick={onSort}>
          PNL
        </DataTableSortButton>
        <DataTableSortButton direction={null}>Size</DataTableSortButton>
      </>,
    );
    const pnl = screen.getByRole("button", { name: "PNL" });
    expect(pnl.querySelector("svg")?.getAttribute("data-sort-direction")).toBe("desc");
    expect(
      screen
        .getByRole("button", { name: "Size" })
        .querySelector("svg")
        ?.getAttribute("data-sort-direction"),
    ).toBe("none");
    fireEvent.click(pnl);
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("cardHeader 列桌面仍是普通列（表头不变），卡片态上提到卡片头部", () => {
    const columns: DataTableColumn<Row>[] = [
      { id: "px", header: "Price", cell: (r) => r.px },
      { id: "coin", header: "Market", cardHeader: true, cell: (r) => r.coin },
    ];
    const { unmount } = render(
      <DataTable columns={columns} data={ROWS} getRowKey={(r) => r.coin} />,
    );
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    unmount();
    render(<DataTable columns={columns} data={ROWS} layout="card" getRowKey={(r) => r.coin} />);
    const first = document.querySelector("dl");
    expect([...first!.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Price"]);
    expect(first!.querySelector("dd")?.textContent).toBe("BTC");
  });
});

describe("dataTableAriaSort", () => {
  it("只有当前排序列带方向，其余恒为 none", () => {
    expect(dataTableAriaSort({ key: "name", direction: "asc" }, "name")).toBe("ascending");
    expect(dataTableAriaSort({ key: "name", direction: "desc" }, "name")).toBe("descending");
    expect(dataTableAriaSort({ key: "name", direction: "asc" }, "stake")).toBe("none");
  });
});
