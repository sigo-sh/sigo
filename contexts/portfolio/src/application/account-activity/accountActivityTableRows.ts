/**
 * 挂单 + 三张历史表的表格行管线（ADR-0009）：筛选 → 按该表排序规格排序 → 可见窗口截断。
 * 谓词 / 排序规格留在 `accountActivityProjection` / `accountActivityOrdering` 原处，这里只串成一条。
 */
import {
  sortFundingHistoryRows,
  sortOpenOrderRows,
  sortOrderHistoryRows,
  sortTradeHistoryRows,
  type AccountActivityOrdering,
} from "./accountActivityOrdering";
import {
  filterAccountActivityRows,
  type AccountActivityRowFilter,
} from "./accountActivityProjection";
import type {
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
  AccountOpenOrderRow,
} from "./accountActivityRows";

/** 四张带内核排序规格的表（挂单 + 三张历史表）的行类型。 */
interface AccountActivitySortedTableRow {
  readonly openOrders: AccountOpenOrderRow;
  readonly tradeHistory: AccountFillRow;
  readonly fundingHistory: AccountFundingRow;
  readonly orderHistory: AccountHistoricalOrderRow;
}

export type AccountActivitySortedTableKey = keyof AccountActivitySortedTableRow;

type TableSorter<T> = (
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering | null,
) => ReadonlyArray<T>;

const TABLE_SORTERS: {
  readonly [K in AccountActivitySortedTableKey]: TableSorter<AccountActivitySortedTableRow[K]>;
} = {
  openOrders: sortOpenOrderRows,
  tradeHistory: sortTradeHistoryRows,
  fundingHistory: sortFundingHistoryRows,
  orderHistory: sortOrderHistoryRows,
};

export interface AccountActivityTableRows<T> {
  /** 筛选后的全部行（未截断，保留输入顺序）：「匹配总数」按它数。 */
  readonly filteredRows: ReadonlyArray<T>;
  /** 筛选后按有效排序排好的全部行（未截断）：导出 / 全量消费用。 */
  readonly sortedRows: ReadonlyArray<T>;
  /** 可见窗口内的行（`sortedRows` 截前 `limit` 条）。 */
  readonly visibleRows: ReadonlyArray<T>;
}

/**
 * 挂单 / 三张历史表：筛选 → 按该表排序规格排序 → 可见窗口截断（`limit` 省略即不截断）。
 * `ordering` 为 `null` 时保留权威输入顺序。
 */
export function projectAccountActivityTableRows<K extends AccountActivitySortedTableKey>(
  table: K,
  rows: ReadonlyArray<AccountActivitySortedTableRow[K]>,
  filter: AccountActivityRowFilter,
  ordering: AccountActivityOrdering | null,
  limit?: number,
): AccountActivityTableRows<AccountActivitySortedTableRow[K]> {
  const sort = TABLE_SORTERS[table] as TableSorter<AccountActivitySortedTableRow[K]>;
  // 与 `projectAccountActivityRows` 同一条管线（筛 → 排 → 截），多交出截断前的整份已排序行。
  const filteredRows = filterAccountActivityRows(rows, filter);
  const sortedRows = sort(filteredRows, ordering);
  const visibleRows = limit === undefined ? sortedRows : sortedRows.slice(0, limit);
  return { filteredRows, sortedRows, visibleRows };
}
