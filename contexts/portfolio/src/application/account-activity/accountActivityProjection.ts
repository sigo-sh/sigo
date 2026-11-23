export type AccountActivityTypeFilter = "all" | "spot" | "perps" | "outcomes";
export type AccountActivitySideFilter = "all" | "buy" | "sell";
export type AccountActivityRoleFilter = "all" | "maker" | "taker";
export type AccountActivityMarketFilter = "all" | "active" | `market:${string}`;

export interface AccountActivityRowIdentity {
  readonly type: Exclude<AccountActivityTypeFilter, "all">;
  readonly side: Exclude<AccountActivitySideFilter, "all">;
  readonly role?: Exclude<AccountActivityRoleFilter, "all">;
  /** 跨 context 不碰撞的 canonical identity，例如 `perp:ETH` / `spot:@1` / `outcome:#100`。 */
  readonly marketKey: string;
  readonly marketLabel: string;
  /**
   * Market 筛选项的候选展示名（SIGLA-1289，对齐官方）：perps 主 DEX = `baseSymbol`（`ETH`），
   * HIP-3 = `{baseSymbol} ({dex})`（`TSLA (xyz)`），spot = base token 显示名（`PURR`），
   * outcome 维持 `marketLabel`。缺省时 {@link activityMarketOptions} 退回 `marketLabel`
   * （历史调用方未派生此字段，不因此丢选项）。
   */
  readonly marketFilterLabel?: string | undefined;
}

export interface AccountActivityRowFilter {
  readonly type?: AccountActivityTypeFilter;
  readonly side?: AccountActivitySideFilter;
  readonly role?: AccountActivityRoleFilter;
  readonly market?: AccountActivityMarketFilter;
  readonly activeMarketKey?: string | undefined;
  readonly activeMarketKeys?: ReadonlyArray<string> | undefined;
}

export interface AccountActivityMarketOption {
  readonly value: `market:${string}`;
  readonly label: string;
}

export function projectAccountActivityRows<T extends AccountActivityRowIdentity>(
  rows: ReadonlyArray<T>,
  filter: AccountActivityRowFilter,
  sortRows: (filteredRows: ReadonlyArray<T>) => ReadonlyArray<T>,
  limit?: number,
): {
  readonly filteredRows: ReadonlyArray<T>;
  readonly visibleRows: ReadonlyArray<T>;
} {
  const filteredRows = filterAccountActivityRows(rows, filter);
  const sortedRows = sortRows(filteredRows);
  return {
    filteredRows,
    visibleRows: limit === undefined ? sortedRows : sortedRows.slice(0, limit),
  };
}

export function filterAccountActivityRows<T extends AccountActivityRowIdentity>(
  rows: ReadonlyArray<T>,
  filter: AccountActivityRowFilter,
): ReadonlyArray<T> {
  return rows.filter((row) => {
    if (filter.type && filter.type !== "all" && row.type !== filter.type) return false;
    if (filter.side && filter.side !== "all" && row.side !== filter.side) return false;
    if (filter.role && filter.role !== "all" && row.role !== filter.role) return false;
    if (filter.market === "active") {
      return (
        filter.activeMarketKeys?.includes(row.marketKey) ?? row.marketKey === filter.activeMarketKey
      );
    }
    if (filter.market?.startsWith("market:")) {
      return row.marketKey === filter.market.slice("market:".length);
    }
    return true;
  });
}

/**
 * 把筛选上下文的单个 `activeMarketKey` / 多腿 `activeMarketKeys` 规整成
 * {@link activityMarketOptions} 要的 keys 集合——各调用方的 filter 形状一致，不必各自判断。
 */
export function activeMarketKeysOf(
  filter: Pick<AccountActivityRowFilter, "activeMarketKey" | "activeMarketKeys">,
): ReadonlyArray<string> | undefined {
  return (
    filter.activeMarketKeys ??
    (filter.activeMarketKey === undefined ? undefined : [filter.activeMarketKey])
  );
}

export interface ActivityMarketOptionsConfig {
  /**
   * 宿主当前市场的 canonical key 集合（交易页 `activeMarketKey` / vault 多腿 `activeMarketKeys`）
   * ——命中的选项置顶（紧跟 All / Active 之后），其余按 label 字母序（SIGLA-1289，对齐官方
   * `f0`：先 `localeCompare`，再把 active 选项提前）。省略或空集 = 纯字母序。
   */
  readonly activeMarketKeys?: ReadonlyArray<string> | undefined;
}

export function activityMarketOptions(
  rows: ReadonlyArray<AccountActivityRowIdentity>,
  config: ActivityMarketOptionsConfig = {},
): ReadonlyArray<AccountActivityMarketOption> {
  const rowByKey = new Map<string, AccountActivityRowIdentity>();
  rows.forEach((row) => rowByKey.set(row.marketKey, row));

  // 候选 label（撞车判据的输入）：各行派生的筛选专用名，缺省退回 marketLabel。
  const candidateLabel = (row: AccountActivityRowIdentity): string =>
    row.marketFilterLabel ?? row.marketLabel;

  const candidateCounts = new Map<string, number>();
  rowByKey.forEach((row) => {
    const label = candidateLabel(row);
    candidateCounts.set(label, (candidateCounts.get(label) ?? 0) + 1);
  });

  const activeKeys = new Set(config.activeMarketKeys ?? []);

  return [...rowByKey.entries()]
    .map(([key, row]) => {
      const candidate = candidateLabel(row);
      // 同一选项列表里两个选项候选 label 撞车（如同 base 不同 quote 的 spot 市场）——
      // 两者都回退印完整 pair 名，消歧义优先于简洁（SIGLA-1289 Agent Brief）。
      const label = (candidateCounts.get(candidate) ?? 0) > 1 ? row.marketLabel : candidate;
      return { value: `market:${key}` as const, label, isActive: activeKeys.has(key) };
    })
    .sort((left, right) => {
      if (left.isActive !== right.isActive) return left.isActive ? -1 : 1;
      return left.label.localeCompare(right.label) || left.value.localeCompare(right.value);
    })
    .map(({ value, label }) => ({ value, label }));
}

/**
 * Market 筛选项：从**未过滤**的全量行派生；宿主当前市场（`activeMarketKey` / 多腿 `activeMarketKeys`）
 * 命中的选项置顶，其余按 label 字母序（SIGLA-1289）。
 */
export function accountActivityMarketOptions(
  rows: ReadonlyArray<AccountActivityRowIdentity>,
  active: Pick<AccountActivityRowFilter, "activeMarketKey" | "activeMarketKeys">,
): ReadonlyArray<AccountActivityMarketOption> {
  return activityMarketOptions(rows, { activeMarketKeys: activeMarketKeysOf(active) });
}
