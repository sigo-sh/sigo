/**
 * 账户活动表头排序的 web 接线：有效排序 = 用户选的 ?? 表默认（官方每张表都有默认降序列），
 * 点列头走官方两态（升 ↔ 降，换列从升序起，`toggleAccountActivityOrdering`）。
 *
 * 排序存哪由调用方给：Balances / Positions / Open Orders / 三张历史表进两壳共用的偏好契约（持久化）；
 * TWAP / Chase 子表不在契约里，存视图状态（会话内，不持久化）。
 * 默认排序（`ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS`）与翻向规则都取 `@sigla/portfolio/shell`（ADR-0323 §5）。
 */
import type { AccountActivityOrdering, AccountActivitySortTable } from "@sigla/portfolio";
import {
  ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS,
  toggleAccountActivityOrdering,
} from "@sigla/portfolio/shell";

/** 一张表的表头排序：表头高亮与行序都读 `ordering`，点列头调 `onOrderingChange`。 */
export interface AccountActivityTableSorting {
  readonly ordering: AccountActivityOrdering;
  readonly onOrderingChange: (column: string) => void;
}

/** 有效排序：用户没选过（null / 缺省）即该表默认排序。 */
export function effectiveAccountActivityOrdering(
  table: AccountActivitySortTable,
  stored: AccountActivityOrdering | null | undefined,
): AccountActivityOrdering {
  return stored ?? ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS[table];
}

/** 绑好内核默认排序与翻向规则的一张表的表头排序。 */
export function accountActivityTableSorting(
  table: AccountActivitySortTable,
  stored: AccountActivityOrdering | null | undefined,
  save: (ordering: AccountActivityOrdering) => void,
): AccountActivityTableSorting {
  const fallback = ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS[table];
  return {
    ordering: stored ?? fallback,
    onOrderingChange: (column) =>
      save(toggleAccountActivityOrdering(stored ?? null, column, fallback)),
  };
}
