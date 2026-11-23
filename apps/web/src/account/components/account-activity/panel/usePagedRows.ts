/**
 * 历史表分页（Portfolio View All，SIGLA-1248）：按 `pageSize` 切页，官方 `x-y of N` 口径。
 *
 * `pageSize` 缺省 = 不分页，原样透传（交易页 30 行窗口 / vault 分批挂载走各自路径）。
 * 筛选使总数缩小时页码夹到最后一页（派生，不进 effect）；不因行数变化回第 1 页——
 * 新成交 / 新结算推入时用户正在翻的页不该被拽走。
 */
import { useState } from "react";

export interface PagedRows<T> {
  readonly rows: ReadonlyArray<T>;
  /** 分页器；未启用分页或无行时为 `null`。 */
  readonly pager: {
    /** 当前页首末行序号（1 起，闭区间）与总数：「from-to of total」。 */
    readonly from: number;
    readonly to: number;
    readonly total: number;
    readonly hasPrevious: boolean;
    readonly hasNext: boolean;
    readonly previous: () => void;
    readonly next: () => void;
  } | null;
}

export function usePagedRows<T>(
  rows: ReadonlyArray<T>,
  pageSize: number | undefined,
): PagedRows<T> {
  const [requestedPage, setPage] = useState(0);
  if (!pageSize || rows.length === 0) return { rows, pager: null };
  const lastPage = Math.ceil(rows.length / pageSize) - 1;
  const page = Math.min(requestedPage, lastPage);
  const start = page * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  return {
    rows: pageRows,
    pager: {
      from: start + 1,
      to: start + pageRows.length,
      total: rows.length,
      hasPrevious: page > 0,
      hasNext: page < lastPage,
      previous: () => setPage(Math.max(0, page - 1)),
      next: () => setPage(Math.min(lastPage, page + 1)),
    },
  };
}
