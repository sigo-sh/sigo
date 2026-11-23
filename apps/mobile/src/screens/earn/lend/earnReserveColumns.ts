// Explore › Earn 的 Supply / Borrow 列集元数据：列名文案、排序规则（列头点击与 `Sort by` sheet 共用）。
// 列集即 `projectEarnTables` 给的 `columns`（Portfolio Margin 已隐藏利息列）。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { BorrowTableColumn, EarnTableOrdering, SupplyTableColumn } from "@sigla/lending";

export type EarnSide = "supply" | "borrow";

export const SUPPLY_COLUMN_LABEL: Record<SupplyTableColumn, MessageDescriptor> = {
  asset: msg`Asset`,
  ltv: msg`LTV`,
  apy: msg`APY`,
  oraclePrice: msg`Oracle Price`,
  liquidationPrice: msg`Liquidation Price`,
  yourSupplied: msg`Your Supplied`,
  yourInterestEarned: msg`Your Interest Earned`,
  totalSupplied: msg`Total Supplied`,
  action: msg`Action`,
};

export const BORROW_COLUMN_LABEL: Record<BorrowTableColumn, MessageDescriptor> = {
  asset: msg`Asset`,
  ltv: msg`LTV`,
  apy: msg`APY`,
  oraclePrice: msg`Oracle Price`,
  yourBorrowed: msg`Your Borrowed`,
  yourInterestOwed: msg`Your Interest Owed`,
  totalBorrowed: msg`Total Borrowed`,
  action: msg`Action`,
};

/** 资产（行头）与动作（sheet 底栏按钮）之外的字段列；`action` 列不作为排序项暴露。 */
export type FieldColumn<Column extends string> = Exclude<Column, "asset" | "action">;

export function fieldColumns<Column extends string>(
  columns: ReadonlyArray<Column>,
): FieldColumn<Column>[] {
  return columns.filter(
    (column): column is FieldColumn<Column> => column !== "asset" && column !== "action",
  );
}

export function sortableColumns<Column extends string>(columns: ReadonlyArray<Column>): Column[] {
  return columns.filter((column) => column !== "action");
}

/** 同 web 列头点击：同列翻转方向，换列从升序起。 */
export function nextOrdering<Column extends string>(
  current: EarnTableOrdering<Column>,
  column: Column,
): EarnTableOrdering<Column> {
  return {
    key: column,
    direction: current.key === column && current.direction === "asc" ? "desc" : "asc",
  };
}
