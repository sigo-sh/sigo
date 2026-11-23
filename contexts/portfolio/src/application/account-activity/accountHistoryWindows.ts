/**
 * 三张历史表（Trade / Funding / Order History）的卡片窗口（ADR-0009）：筛选 → 该表排序 → 截断 →
 * 卡片视图模型。管线在 `projectAccountHistoryTable`，这里只按表绑定排序规格与逐行展示投影。
 */
import type { AccountHistoryRead } from "../accountHistoryRead";
import type {
  PortfolioFundingActivityRow,
  PortfolioOrderHistoryActivityRow,
  PortfolioTradeActivityRow,
} from "../PortfolioActivityData";
import {
  sortFundingHistoryRows,
  sortOrderHistoryRows,
  sortTradeHistoryRows,
  type AccountActivityOrdering,
} from "./accountActivityOrdering";
import {
  presentAccountFillRow,
  presentAccountFundingRow,
  presentAccountHistoricalOrderRow,
} from "./accountActivityPresentation";
import type { AccountActivityRowFilter } from "./accountActivityProjection";
import type {
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
} from "./accountActivityRows";
import {
  projectAccountHistoryTable,
  type AccountHistoryTableWindow,
} from "./accountHistoryTableProjection";

/** 历史表窗口的输入：读状态 + 筛选 + 是否有生效筛选 + 排序（`null` = 保留权威顺序）+ 可见窗口。 */
export interface AccountHistoryWindowInput<TRow> {
  readonly read: AccountHistoryRead<TRow>;
  readonly filter: AccountActivityRowFilter;
  readonly hasActiveFilters: boolean;
  readonly ordering: AccountActivityOrdering | null;
  /** 可见窗口大小；省略即不截断。 */
  readonly limit?: number;
  readonly locale: string;
}

/** Trade History 窗口：筛选 → 排序 → 截断 → 成交卡片视图模型。 */
export function projectTradeHistoryWindow(
  input: AccountHistoryWindowInput<AccountFillRow>,
): AccountHistoryTableWindow<PortfolioTradeActivityRow> {
  const { ordering, locale, ...rest } = input;
  return projectAccountHistoryTable({
    ...rest,
    sortRows: (rows) => sortTradeHistoryRows(rows, ordering),
    present: (row) => presentAccountFillRow(row, locale),
  });
}

/** Funding History 窗口。 */
export function projectFundingHistoryWindow(
  input: AccountHistoryWindowInput<AccountFundingRow>,
): AccountHistoryTableWindow<PortfolioFundingActivityRow> {
  const { ordering, locale, ...rest } = input;
  return projectAccountHistoryTable({
    ...rest,
    sortRows: (rows) => sortFundingHistoryRows(rows, ordering),
    present: (row) => presentAccountFundingRow(row, locale),
  });
}

/** Order History 窗口。 */
export function projectOrderHistoryWindow(
  input: AccountHistoryWindowInput<AccountHistoricalOrderRow>,
): AccountHistoryTableWindow<PortfolioOrderHistoryActivityRow> {
  const { ordering, locale, ...rest } = input;
  return projectAccountHistoryTable({
    ...rest,
    sortRows: (rows) => sortOrderHistoryRows(rows, ordering),
    present: (row) => presentAccountHistoricalOrderRow(row, locale),
  });
}
