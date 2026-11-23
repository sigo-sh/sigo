/**
 * sortPositionRows —— 持仓表按有效排序排行（两种视角共用）。依赖 mark 的列读渲染这一刻的快照
 * （见 {@link positionSortValue}）。
 */
import type { PositionMarginViewSource } from "@sigla/perps";
import { positionMarginView } from "@sigla/perps/shell";
import type { AccountActivityOrdering, AccountActivitySortValue } from "@sigla/portfolio";
import { sortAccountActivityRows } from "@sigla/portfolio/shell";
import { safeBN } from "@sigla/shared-kernel";

import type { PositionsTableRow } from "./PositionsTable";

/**
 * 排序值：依赖 mark 的列（Position Value / Mark / PNL）在渲染这一刻读 mark 快照——不订阅，
 * 不让每个 tick 重排整表；持仓快照每次推送（约 5s）时随重渲刷新顺序。
 */
function positionSortValue(
  row: PositionsTableRow,
  column: string,
  readMark: (coin: string) => string,
): AccountActivitySortValue {
  const { position: p, market: m } = row;
  const markPx = readMark(p.coin);
  const source: PositionMarginViewSource = {
    position: p,
    market: m,
    account: row.account,
    markPrice: markPx,
  };
  const view = positionMarginView(source);
  switch (column) {
    case "market":
      return m.displayName;
    case "size":
      return p.absSize;
    case "positionValue":
      return view?.notional;
    case "entryPrice":
      return p.entryPrice;
    case "markPrice":
      return markPx ? safeBN(markPx) : undefined;
    case "pnl":
      return view?.unrealizedPnL;
    case "liquidationPrice":
      return p.liquidationPrice;
    case "margin":
      return p.marginUsed;
    case "funding":
      return p.cumFunding.sinceOpen.negated();
    default:
      return undefined;
  }
}

/** 按有效排序排行；mark 依赖列读渲染这一刻的快照（见 {@link positionSortValue}）。 */
export function sortPositionRows<R extends PositionsTableRow>(
  rows: ReadonlyArray<R>,
  ordering: AccountActivityOrdering,
  readMark: (coin: string) => string,
): R[] {
  return [
    ...sortAccountActivityRows(rows, ordering.direction, (row) =>
      positionSortValue(row, ordering.column, readMark),
    ),
  ];
}
