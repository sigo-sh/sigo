/**
 * sortOutcomePositionRows —— Outcomes 持仓表按有效排序排行。
 *
 * 与持仓表的 `sortPositionRows` 不同：outcome 的 mark 已在 `projectOutcomePositions`
 * （spotAssetCtx markPx，SIGLA-1449）烤进每行，排序值直接读字段即可，不必像 perps 持仓
 * 那样每次渲染现读 mark 快照。
 */
import type { OutcomePosition } from "@sigla/outcome";
import type { AccountActivityOrdering, AccountActivitySortValue } from "@sigla/portfolio";
import { sortAccountActivityRows } from "@sigla/portfolio/shell";

/** Market 按名称排序，其余列按数值（父票 Implementation Decisions「排序」）。 */
function outcomePositionSortValue(row: OutcomePosition, column: string): AccountActivitySortValue {
  switch (column) {
    case "market":
      return row.marketLabel;
    case "size":
      return row.size;
    case "availableSize":
      return row.availableSize;
    case "positionValue":
      return row.positionValue;
    case "entryPrice":
      return row.entryPrice;
    case "markPrice":
      return row.markPrice;
    case "pnl":
      return row.pnl;
    default:
      return undefined;
  }
}

export function sortOutcomePositionRows(
  rows: ReadonlyArray<OutcomePosition>,
  ordering: AccountActivityOrdering,
): OutcomePosition[] {
  return [
    ...sortAccountActivityRows(rows, ordering.direction, (row) =>
      outcomePositionSortValue(row, ordering.column),
    ),
  ];
}
