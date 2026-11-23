import type { ReactNode } from "react";

import type { EarnTableOrdering } from "@sigla/lending";
import type { DataTableColumn } from "@sigla/uikit";

import { SortableColumnTitle } from "./EarnTableCells";

/**
 * 两张 Earn 表的 uikit `DataTable` 列：桌面按 projection 列集全列可排序；窄屏只留 sticky 资产列作卡片头，
 * 其余字段由 `mobileRowFooter` 按行角色渲染（官方 390px 卡片字段集随 Reserve Role 不同）。
 */
export function earnTableColumns<Row, Column extends string>(input: {
  readonly cardLayout: boolean;
  readonly columns: ReadonlyArray<Column>;
  readonly assetColumn: Column;
  readonly assetTestId: string;
  readonly ordering: EarnTableOrdering<Column>;
  readonly onSort: (column: Column) => void;
  readonly label: (column: Column) => string;
  readonly cell: (column: Column, row: Row) => ReactNode;
}): DataTableColumn<Row>[] {
  const { assetColumn, assetTestId, cell, label } = input;
  if (input.cardLayout) {
    return [
      {
        id: assetColumn,
        header: label(assetColumn),
        sticky: true,
        cellProps: () => ({ "data-testid": assetTestId }),
        cell: (row) => cell(assetColumn, row),
      },
    ];
  }
  return input.columns.map((column) => ({
    id: column,
    header: (
      <SortableColumnTitle
        column={column}
        label={label(column)}
        ordering={input.ordering}
        onSort={input.onSort}
      />
    ),
    mobileHeader: label(column),
    className: "font-mono",
    ...(column === assetColumn ? { cellProps: () => ({ "data-testid": assetTestId }) } : {}),
    cell: (row) => cell(column, row),
  }));
}
