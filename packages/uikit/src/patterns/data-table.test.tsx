import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DataTable, type DataTableColumn } from "./data-table";

interface Market {
  coin: string;
  price: string;
}

const COLUMNS: DataTableColumn<Market>[] = [
  { id: "coin", header: "Market", cell: (m) => m.coin },
  { id: "price", header: "Last price", numeric: true, cell: (m) => m.price },
];
const ROWS: Market[] = [
  { coin: "BTC", price: "97,412.5" },
  { coin: "ETH", price: "3,418.20" },
];

describe("DataTable", () => {
  it("按列渲染表头与行，行按 data 顺序", () => {
    render(
      <DataTable aria-label="Markets" columns={COLUMNS} data={ROWS} getRowKey={(m) => m.coin} />,
    );

    const table = screen.getByRole("table", { name: "Markets" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["Market", "Last price"]);
    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(
      bodyRows.map((r) =>
        within(r)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ["BTC", "97,412.5"],
      ["ETH", "3,418.20"],
    ]);
  });

  it("数字列表头与单元格右对齐、等宽数字；文字列不受影响", () => {
    render(
      <DataTable aria-label="Markets" columns={COLUMNS} data={ROWS} getRowKey={(m) => m.coin} />,
    );

    const priceHeader = screen.getByRole("columnheader", { name: "Last price" });
    const priceCell = screen.getByRole("cell", { name: "97,412.5" });
    for (const el of [priceHeader, priceCell]) {
      expect(el.className).toContain("text-right");
    }
    expect(priceCell.className).toContain("font-mono");
    expect(screen.getByRole("cell", { name: "BTC" }).className).not.toContain("text-right");
  });

  it("dense 档行高走 --row-dense，缺省走 --row", () => {
    const { rerender } = render(
      <DataTable aria-label="Book" columns={COLUMNS} data={ROWS} getRowKey={(m) => m.coin} />,
    );
    expect(screen.getAllByRole("row")[1]!.className).toContain("h-row");
    expect(screen.getAllByRole("row")[1]!.className).not.toContain("h-row-dense");

    rerender(
      <DataTable
        aria-label="Book"
        density="dense"
        columns={COLUMNS}
        data={ROWS}
        getRowKey={(m) => m.coin}
      />,
    );
    expect(screen.getAllByRole("row")[1]!.className).toContain("h-row-dense");
  });

  it("无数据时空状态占满整行", () => {
    render(
      <DataTable
        aria-label="Markets"
        columns={COLUMNS}
        data={[]}
        getRowKey={(m) => m.coin}
        emptyState={<span>No markets</span>}
      />,
    );

    const cell = screen.getByRole("cell", { name: "No markets" });
    expect(cell.getAttribute("colspan")).toBe("2");
  });
});
