// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { DataTable } from "@sigla/uikit";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { sortableTableHeader } from "../buildSortableTableHeader";

describe("sortableTableHeader", () => {
  it("可排序列是原生按钮，并把当前方向暴露到 columnheader", () => {
    const onOrderingChange = vi.fn();
    render(
      <DataTable
        getRowKey={(row) => row.id}
        data={[{ id: "one" }]}
        columns={[
          {
            ...sortableTableHeader(
              "Price",
              "price",
              { column: "price", direction: "desc" },
              onOrderingChange,
            ),
            id: "price",
            cell: (row) => row.id,
          },
          { id: "cancel", header: "Cancel", cell: () => "Cancel" },
        ]}
      />,
    );

    expect(screen.getByRole("columnheader", { name: "Price" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
    expect(screen.getByRole("columnheader", { name: "Cancel" }).getAttribute("aria-sort")).toBe(
      null,
    );
    fireEvent.click(screen.getByRole("button", { name: "Price" }));
    expect(onOrderingChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("columnheader", { name: "Price" }));
    expect(onOrderingChange).toHaveBeenCalledTimes(2);
    expect(onOrderingChange).toHaveBeenCalledWith("price");
    cleanup();
  });
});
