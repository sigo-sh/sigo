import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DataTable } from "./data-table.tsx";

// jsdom 无布局，窗口为空；换成固定窗口验证「只渲染窗口内的行 + 上下占位」的接线。
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => ({
    getVirtualItems: () => [
      { index: 5, key: 5, start: 180, end: 216 },
      { index: 6, key: 6, start: 216, end: 252 },
    ],
    getTotalSize: () => 36 * 100,
    measureElement: () => undefined,
  }),
}));

const ROWS = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}` }));

describe("DataTable virtualize", () => {
  it("只渲染窗口内的行，上下用占位行撑出总高", () => {
    const { container } = render(
      <DataTable
        virtualize
        columns={[{ id: "id", header: "Id", cell: (r) => r.id }]}
        data={ROWS}
        getRowKey={(r) => r.id}
      />,
    );
    expect(screen.getByText("r5")).toBeInTheDocument();
    expect(screen.getByText("r6")).toBeInTheDocument();
    expect(screen.queryByText("r0")).not.toBeInTheDocument();
    const spacers = [...container.querySelectorAll<HTMLElement>("tbody td[style]")];
    expect(spacers.map((s) => s.style.height)).toEqual(["180px", `${3600 - 252}px`]);
  });
});
