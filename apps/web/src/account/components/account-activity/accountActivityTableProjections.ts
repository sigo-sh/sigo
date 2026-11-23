/**
 * 共享账户活动表的挂单 / 历史表投影接线：偏好（筛选 + 排序）→ 可见行 + 窗口反馈。
 *
 * 筛选谓词、排序与窗口截断都在 `@sigla/portfolio/shell` 的 `projectAccountActivityTableRows`；
 * 这里只把三张历史表与挂单表的偏好接上，让 `AccountActivityView` 只管 tab 装配。行序按有效排序
 * （偏好 ?? 表默认）排，与表头高亮同源。
 *
 * Trade / Funding History 另给 `exportRows`（「Export as CSV」）：筛选后的**全部**已加载行按同一份
 * 有效排序排好，不受可见窗口截断与分批挂载影响（与可见行同一次排序，截窗前的整份）。
 */
import type { AccountActivityHistoryTableKey, AccountActivityPreferences } from "@sigla/portfolio";
import {
  hasActiveAccountActivityFilters,
  projectAccountActivityTableRows,
} from "@sigla/portfolio/shell";

import type { AccountActivityData } from "./accountActivityData";
import { effectiveAccountActivityOrdering } from "./accountActivitySorting";
import type { AccountActivityWindowModel } from "./panel/accountActivityWindowModel";

export function projectAccountActivityTables(
  activity: AccountActivityData["activity"],
  preferences: AccountActivityPreferences,
  options: {
    /** 历史表可见窗口；`undefined` = 不截断。 */
    readonly historyRowLimit: number | undefined;
    readonly clearFilters: (table: AccountActivityHistoryTableKey) => void;
  },
) {
  const { historyRowLimit, clearFilters } = options;
  const { activeMarketKey } = activity;
  const { openOrders, tradeHistory, fundingHistory, orderHistory } = preferences.tables;
  // 窗口反馈（SIGLA-517）：「筛完零命中」要能区分匹配总数与未过滤总数，
  // 少一个就分不清「被筛没了」与「账户本来就没有」。
  const hasActiveFilters = {
    tradeHistory: hasActiveAccountActivityFilters(preferences, "tradeHistory"),
    fundingHistory: hasActiveAccountActivityFilters(preferences, "fundingHistory"),
    orderHistory: hasActiveAccountActivityFilters(preferences, "orderHistory"),
  };
  const windowOf = (
    table: AccountActivityHistoryTableKey,
    matchingCount: number,
    totalCount: number,
  ): AccountActivityWindowModel => ({
    matchingCount,
    totalCount,
    hasActiveFilters: hasActiveFilters[table],
    onClearFilters: () => clearFilters(table),
  });

  const openOrderRows = projectAccountActivityTableRows(
    "openOrders",
    activity.openOrders,
    {
      type: openOrders.type,
      side: openOrders.side,
      market: openOrders.market,
      activeMarketKey,
    },
    effectiveAccountActivityOrdering("openOrders", openOrders.ordering),
  );
  const fillRows = projectAccountActivityTableRows(
    "tradeHistory",
    activity.fills,
    {
      type: tradeHistory.type,
      side: tradeHistory.side,
      role: tradeHistory.role,
      market: tradeHistory.market,
      activeMarketKey,
    },
    effectiveAccountActivityOrdering("tradeHistory", tradeHistory.ordering),
    historyRowLimit,
  );
  const fundingRows = projectAccountActivityTableRows(
    "fundingHistory",
    activity.fundings,
    { side: fundingHistory.side, market: fundingHistory.market, activeMarketKey },
    effectiveAccountActivityOrdering("fundingHistory", fundingHistory.ordering),
    historyRowLimit,
  );
  const orderHistoryRows = projectAccountActivityTableRows(
    "orderHistory",
    activity.historicalOrders,
    {
      type: orderHistory.type,
      side: orderHistory.side,
      market: orderHistory.market,
      activeMarketKey,
    },
    effectiveAccountActivityOrdering("orderHistory", orderHistory.ordering),
    historyRowLimit,
  );

  return {
    openOrders: openOrderRows,
    tradeHistory: {
      rows: fillRows.visibleRows,
      window: windowOf("tradeHistory", fillRows.filteredRows.length, activity.fills.length),
      exportRows: () => fillRows.sortedRows,
    },
    fundingHistory: {
      rows: fundingRows.visibleRows,
      window: windowOf("fundingHistory", fundingRows.filteredRows.length, activity.fundings.length),
      exportRows: () => fundingRows.sortedRows,
    },
    orderHistory: {
      rows: orderHistoryRows.visibleRows,
      window: windowOf(
        "orderHistory",
        orderHistoryRows.filteredRows.length,
        activity.historicalOrders.length,
      ),
    },
  };
}
