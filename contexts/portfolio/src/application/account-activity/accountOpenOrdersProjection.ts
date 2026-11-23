// Open Orders 面板的 `filter → sort → 反馈计数` 单一语义来源（SIGLA-513）。
//
// 🔒 为什么整条管线归 application：Open Orders 与三张历史表共享同一条空态判据——
// **筛完零命中 ≠ 账户本来就没有挂单**——但它没有 30 行窗口，所以复用不了
// `projectAccountHistoryTable`。两壳各自把「过滤 → 排序 → 数一数」串一遍，就会在
// 「市场选项从过滤前还是过滤后的行派生」「Type 算不算生效筛选」这类地方分叉：
// 前者会让用户选中一个市场后其余选项自己消失，后者会把「筛没了」说成「没有挂单」。
//
// 徽标计数 / 卡片 / 空态 / Cancel All 共用返回的这一份可见投影——「看到什么就撤什么」
// 靠的是它们同源，而不是各自再筛一遍。
import { sortOpenOrderRows, type AccountActivityOrdering } from "./accountActivityOrdering";
import {
  activeMarketKeysOf,
  activityMarketOptions,
  projectAccountActivityRows,
  type AccountActivityMarketOption,
  type AccountActivityRowFilter,
} from "./accountActivityProjection";
import type { AccountOpenOrderRow } from "./accountActivityRows";

export interface AccountOpenOrdersProjectionInput {
  /** 未过滤的全量挂单行（跨 Perps / Spot / Outcomes）。 */
  readonly rows: ReadonlyArray<AccountOpenOrderRow>;
  readonly filter: AccountActivityRowFilter;
  /** 该表当前是否有生效筛选（见 `hasActiveAccountActivityFilters`）。 */
  readonly hasActiveFilters: boolean;
  /** 无显式 ordering（`null`）时保留权威输入顺序。 */
  readonly ordering: AccountActivityOrdering | null;
}

export interface AccountOpenOrdersProjection {
  /** 过滤 + 排序后的可见行；不截断（挂单没有历史表那种 30 行窗口）。 */
  readonly visibleRows: ReadonlyArray<AccountOpenOrderRow>;
  /** 可见行数 = 匹配总数（无窗口），单列出来是为了让壳的徽标不再自己数一遍。 */
  readonly matchingCount: number;
  /** 未过滤的挂单总数——区分两类空态要的第二个数。 */
  readonly totalCount: number;
  /** 有生效筛选、账户确实有挂单、但筛完零命中。与「账户零挂单」是两种反馈。 */
  readonly isFilteredEmpty: boolean;
  /** 市场选项从**未过滤**的全量行派生，否则选中一个市场后其它选项会自己消失。 */
  readonly marketOptions: ReadonlyArray<AccountActivityMarketOption>;
}

export function projectAccountOpenOrders(
  input: AccountOpenOrdersProjectionInput,
): AccountOpenOrdersProjection {
  const { visibleRows } = projectAccountActivityRows(input.rows, input.filter, (rows) =>
    sortOpenOrderRows(rows, input.ordering),
  );
  return {
    visibleRows,
    matchingCount: visibleRows.length,
    totalCount: input.rows.length,
    isFilteredEmpty: input.hasActiveFilters && input.rows.length > 0 && visibleRows.length === 0,
    marketOptions: activityMarketOptions(input.rows, {
      activeMarketKeys: activeMarketKeysOf(input.filter),
    }),
  };
}
