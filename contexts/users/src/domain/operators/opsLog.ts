// 运营审计 / 访问日志的 keyset 游标与时间窗（ADR-0283 §7，SIGLA-2347）。
// 游标 = `<createdAt>|<id>`，按 (created_at, id) 倒序；D1 `ops_audit` / `ops_access_log` 与群治理审计共用同一排序键，
// 运营台把几个来源合并成一页时按它归并。

export interface OpsLogCursor {
  readonly createdAt: string;
  readonly id: string;
}

export function formatOpsLogCursor(createdAt: string, id: string): string {
  return `${createdAt}|${id}`;
}

export function parseOpsLogCursor(before: string | undefined): OpsLogCursor | null {
  if (before === undefined) return null;
  const separator = before.lastIndexOf("|");
  if (separator <= 0) return null;
  return { createdAt: before.slice(0, separator), id: before.slice(separator + 1) };
}

/** 新 → 旧：先比时刻，同刻比 ID（与 SQL `ORDER BY created_at DESC, id DESC` 一致）。 */
export function newerOpsLogFirst(a: OpsLogCursor, b: OpsLogCursor): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

/**
 * 时间窗边界规范成存储格式（`Date.toISOString()`，毫秒三位 + `Z`）：存储列按字符串比较，
 * `…T00:00:00Z` 与 `…T00:00:00.000Z` 字典序不同，不规范会漏掉整秒边界上的行。不是合法时刻 = null。
 */
export function normalizeOpsLogInstant(value: string): string | null {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * 几个各自按同一排序键倒序、各自多取了一条的来源归并成一页：取最新的 `limit` 条，
 * 任一来源还有更多（`sourceHasMore`）或归并后超出 `limit` 就给下一页游标。
 */
export function mergeOpsLogPage<T>(
  sources: readonly (readonly T[])[],
  keyOf: (item: T) => OpsLogCursor,
  limit: number,
  sourceHasMore: boolean,
): { readonly items: readonly T[]; readonly nextBefore: string | null } {
  const merged = sources.flat().sort((a, b) => newerOpsLogFirst(keyOf(a), keyOf(b)));
  const items = merged.slice(0, limit);
  const last = items.at(-1);
  const hasMore = merged.length > limit || sourceHasMore;
  if (!hasMore || last === undefined) return { items, nextBefore: null };
  const key = keyOf(last);
  return { items, nextBefore: formatOpsLogCursor(key.createdAt, key.id) };
}
