// 历史表的 `filter → sort → window → presentation` 单一语义来源（SIGLA-517）。
//
// 🔒 为什么整条管线归 application：两壳一旦各自串这四步，就会在「先截断还是先过滤」上分叉——
// 先截断再过滤等于「在最新 30 条里筛」，用户看到的匹配总数是假的。这里固定顺序：
// **对完整匹配集过滤、排序，再取前 N 条**，并把匹配总数与是否截断一起发布，壳只渲染。
//
// 读状态（SIGLA-519 的五态判别联合）原样穿过：本模块只替换 rows，绝不把失败态压成空态。
// 因此 `error` / `loading` / `unavailable` 三态没有行可数，计数恒为 0，壳也就不会在
// 「加载失败」的屏上印出一句「共 0 条匹配记录」。
import type { AccountHistoryRead } from "../accountHistoryRead";
import {
  activeMarketKeysOf,
  activityMarketOptions,
  projectAccountActivityRows,
  type AccountActivityMarketOption,
  type AccountActivityRowFilter,
  type AccountActivityRowIdentity,
} from "./accountActivityProjection";

export interface AccountHistoryTableWindow<TCard> {
  /** 与入参同 kind 的读状态；`ready` / `degraded` 的 rows 已过滤、排序、截断并投影成展示行。 */
  readonly read: AccountHistoryRead<TCard>;
  /** 过滤后的匹配总数（未截断）。无行可数的状态恒为 0。 */
  readonly matchingCount: number;
  /** 当前实际展示的行数。 */
  readonly visibleCount: number;
  /** 匹配总数超出窗口——壳据此显示「当前展示 X / 共 N 条」，无截断时不得显示。 */
  readonly isTruncated: boolean;
  /** 有生效筛选且筛完零命中；与「账户真实零历史」是两种反馈，壳必须分开渲染。 */
  readonly isFilteredEmpty: boolean;
  /** 市场选项从**未过滤**的全量行派生，否则选中一个市场后其它选项会自己消失。 */
  readonly marketOptions: ReadonlyArray<AccountActivityMarketOption>;
}

export interface AccountHistoryTableProjectionInput<TRow, TCard> {
  readonly read: AccountHistoryRead<TRow>;
  readonly filter: AccountActivityRowFilter;
  /** 该表当前是否有生效筛选（见 `hasActiveAccountActivityFilters`）。 */
  readonly hasActiveFilters: boolean;
  readonly sortRows: (rows: ReadonlyArray<TRow>) => ReadonlyArray<TRow>;
  readonly present: (row: TRow) => TCard;
  /** 可见窗口大小；省略即不截断。 */
  readonly limit?: number;
}

function emptyWindow<TCard>(read: AccountHistoryRead<TCard>): AccountHistoryTableWindow<TCard> {
  return {
    read,
    matchingCount: 0,
    visibleCount: 0,
    isTruncated: false,
    isFilteredEmpty: false,
    marketOptions: [],
  };
}

export function projectAccountHistoryTable<TRow extends AccountActivityRowIdentity, TCard>(
  input: AccountHistoryTableProjectionInput<TRow, TCard>,
): AccountHistoryTableWindow<TCard> {
  const { read } = input;
  // 无行态原样转发：这三态没有「匹配集」可言，压成空 ready 会把失败说成空历史。
  if (read.kind === "loading" || read.kind === "unavailable") return emptyWindow(read);
  if (read.kind === "error") return emptyWindow(read);

  const { filteredRows, visibleRows } = projectAccountActivityRows(
    read.rows,
    input.filter,
    input.sortRows,
    input.limit,
  );
  const cards = visibleRows.map(input.present);
  const projected: AccountHistoryRead<TCard> =
    read.kind === "degraded"
      ? { kind: "degraded", rows: cards, retry: read.retry, isRetrying: read.isRetrying }
      : { kind: "ready", rows: cards };

  return {
    read: projected,
    matchingCount: filteredRows.length,
    visibleCount: cards.length,
    isTruncated: filteredRows.length > cards.length,
    isFilteredEmpty: input.hasActiveFilters && read.rows.length > 0 && filteredRows.length === 0,
    marketOptions: activityMarketOptions(read.rows, {
      activeMarketKeys: activeMarketKeysOf(input.filter),
    }),
  };
}
