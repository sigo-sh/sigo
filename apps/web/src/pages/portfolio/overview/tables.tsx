// Portfolio 壳内的弹窗表（Fee / Volume）：uikit DataTable 的薄封装。
import type { ReactNode } from "react";

import { cn, DataTable, type DataTableColumn } from "@sigla/uikit";

import { accentTextClassName } from "../styles";
import type { ModalTableRow } from "../types";

export function ModalTable({
  rows,
  titles,
  leftColumns = 1,
}: {
  readonly rows: readonly ModalTableRow[];
  /** 普通表头传字符串；要可排序的列传 `DataTableSortButton`（见 VolumeDialog）。 */
  readonly titles: readonly ReactNode[];
  /** 前 n 列左对齐（标签列），其余数值列右对齐（稿 `PFFeeScheduleModal` 的 Tier / 14D Volume 两列）。 */
  readonly leftColumns?: number;
}) {
  const columns: DataTableColumn<ModalTableRow>[] = titles.map((title, index) => ({
    id: String(index),
    header: title,
    mobileHeader: typeof title === "string" ? title : "",
    numeric: index >= leftColumns,
    cell: (row) => (
      <span className={row.highlight ? cn(accentTextClassName, "font-bold") : undefined}>
        {row.cells[index]}
      </span>
    ),
  }));

  return (
    // 弹窗内由 Dialog 自己滚；窄屏横滚而非卡片（多列数值对照）
    <DataTable<ModalTableRow>
      data={rows}
      columns={columns}
      getRowKey={(row) => row.id}
      layout="table"
      className="min-w-full"
    />
  );
}
