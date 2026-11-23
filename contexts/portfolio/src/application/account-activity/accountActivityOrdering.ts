import BigNumber from "bignumber.js";

import { accountFillNetClosedPnl, presentAccountOrderStatus } from "./accountActivityPresentation";
import {
  accountActivityDirectionLabel,
  type AccountFillRow,
  type AccountFundingRow,
  type AccountHistoricalOrderRow,
  type AccountOpenOrderRow,
} from "./accountActivityRows";

export interface AccountActivityOrdering {
  readonly column: string;
  readonly direction: "asc" | "desc";
}

export type AccountActivitySortValue = BigNumber | number | string | null | undefined;

function compareConcreteValues(
  left: Exclude<AccountActivitySortValue, null | undefined>,
  right: Exclude<AccountActivitySortValue, null | undefined>,
): number {
  if (BigNumber.isBigNumber(left) && BigNumber.isBigNumber(right)) {
    return left.comparedTo(right) ?? 0;
  }
  if (typeof left === "number" && typeof right === "number") {
    return left === right ? 0 : left < right ? -1 : 1;
  }
  return String(left).localeCompare(String(right), "en");
}

export function sortAccountActivityRows<T>(
  rows: ReadonlyArray<T>,
  direction: AccountActivityOrdering["direction"],
  valueOf: (row: T) => AccountActivitySortValue,
): ReadonlyArray<T> {
  return rows
    .map((row, index) => ({ row, index, value: valueOf(row) }))
    .sort((left, right) => {
      const leftMissing = left.value === null || left.value === undefined;
      const rightMissing = right.value === null || right.value === undefined;
      if (leftMissing || rightMissing) {
        if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
        return left.index - right.index;
      }
      const comparison = compareConcreteValues(left.value!, right.value!);
      return comparison === 0
        ? left.index - right.index
        : direction === "asc"
          ? comparison
          : -comparison;
    })
    .map(({ row }) => row);
}

/** 同列三态循环：默认（null）→ 升序 → 降序 → 默认；换列从升序起。 */
export function nextAccountActivityOrdering(
  current: AccountActivityOrdering | null,
  column: string,
): AccountActivityOrdering | null {
  if (current?.column !== column) return { column, direction: "asc" };
  return current.direction === "asc" ? { column, direction: "desc" } : null;
}

/**
 * 同列两态切换（对齐官方 HL 表头）：同列点击在升 / 降间翻转、**没有「取消排序」态**；换列从升序起。
 * `current === null` = 没存过排序 → 视为当前就是该表默认排序 `defaultOrdering`。
 * 官方实测见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`「排序」。
 */
export function toggleAccountActivityOrdering(
  current: AccountActivityOrdering | null,
  column: string,
  defaultOrdering: AccountActivityOrdering,
): AccountActivityOrdering {
  const effective = current ?? defaultOrdering;
  if (effective.column !== column) return { column, direction: "asc" };
  return { column, direction: effective.direction === "asc" ? "desc" : "asc" };
}

/**
 * 各表默认排序（官方 HL 每张表都有一个默认降序列，FINDINGS「排序」表）。
 * 有效排序 = 用户选的 ?? 表默认，壳不再各自兜底行序。
 * Open Orders 的 `orderValue` 在官方空表上未能验证（FINDINGS「未验证」），按同表口径先定。
 */
export const ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS = {
  balances: { column: "usdcValue", direction: "desc" },
  positions: { column: "positionValue", direction: "desc" },
  outcomes: { column: "positionValue", direction: "desc" },
  openOrders: { column: "orderValue", direction: "desc" },
  twapActive: { column: "size", direction: "desc" },
  twapHistory: { column: "time", direction: "desc" },
  twapFills: { column: "time", direction: "desc" },
  chaseActive: { column: "creationTime", direction: "desc" },
  chaseHistory: { column: "time", direction: "desc" },
  tradeHistory: { column: "time", direction: "desc" },
  fundingHistory: { column: "time", direction: "desc" },
  orderHistory: { column: "time", direction: "desc" },
} as const satisfies Readonly<Record<string, AccountActivityOrdering>>;

export type AccountActivitySortTable = keyof typeof ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS;

/** 各表默认排序（官方每张表一个默认降序列）；有效排序 = 用户选的 ?? 表默认。 */
export type AccountActivityDefaultOrderings = typeof ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS;

export const OPEN_ORDER_SORT_COLUMNS = [
  "time",
  "type",
  "market",
  "direction",
  "size",
  "originalSize",
  "orderValue",
  "price",
] as const;
export const BALANCE_SORT_COLUMNS = [
  "asset",
  "totalBalance",
  "availableBalance",
  "usdcValue",
  "pnl",
  "contract",
] as const;
/** Positions 列（只读视角可排序；PNL / Position Value 依赖实时 mark，排序值由壳按当下 mark 取）。 */
export const POSITION_SORT_COLUMNS = [
  "market",
  "size",
  "positionValue",
  "entryPrice",
  "markPrice",
  "pnl",
  "liquidationPrice",
  "margin",
  "funding",
] as const;
/** Outcomes 持仓列（Close All 不参与排序）；mark 已烤进 `OutcomePosition`，排序值直接读字段。 */
export const OUTCOME_SORT_COLUMNS = [
  "market",
  "size",
  "availableSize",
  "positionValue",
  "entryPrice",
  "markPrice",
  "pnl",
] as const;
export const TRADE_HISTORY_SORT_COLUMNS = [
  "time",
  "market",
  "direction",
  "price",
  "size",
  "tradeValue",
  "fee",
  "closedPnl",
] as const;
export const FUNDING_HISTORY_SORT_COLUMNS = [
  "time",
  "market",
  "size",
  "side",
  "payment",
  "rate",
] as const;
export const ORDER_HISTORY_SORT_COLUMNS = [
  "time",
  "type",
  "market",
  "direction",
  "size",
  "filledSize",
  "orderValue",
  "price",
  "status",
  "orderId",
] as const;

type SortSpecification<T> = Readonly<Record<string, (row: T) => AccountActivitySortValue>>;

function sortWithSpecification<T>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering | null,
  specification: SortSpecification<T>,
): ReadonlyArray<T> {
  if (ordering === null) return rows;
  const valueOf = specification[ordering.column];
  return valueOf ? sortAccountActivityRows(rows, ordering.direction, valueOf) : rows;
}

function openOrderSize(row: AccountOpenOrderRow): BigNumber {
  return row.order.size;
}

function openOrderOriginalSize(row: AccountOpenOrderRow): BigNumber {
  return row.order.originalSize;
}

function openOrderPrice(row: AccountOpenOrderRow): BigNumber {
  return row.order.limitPrice;
}

/**
 * Order Value 排序值：perps 走 `orderValueSortKey`（恒为具体数值，Market 执行 / 整仓 TP/SL
 * 均不缺失），spot / outcome 的 `orderValue` 本就恒为 BigNumber（SIGLA-1240）。
 */
function openOrderValueSortKey(row: AccountOpenOrderRow): BigNumber {
  return row.type === "perps" ? row.order.orderValueSortKey : row.order.orderValue;
}

export function sortOpenOrderRows(
  rows: ReadonlyArray<AccountOpenOrderRow>,
  ordering: AccountActivityOrdering | null,
): ReadonlyArray<AccountOpenOrderRow> {
  return sortWithSpecification(rows, ordering, {
    time: (row) => row.order.timestamp,
    type: (row) => row.order.orderType,
    market: (row) => row.marketLabel,
    direction: accountActivityDirectionLabel,
    size: openOrderSize,
    originalSize: openOrderOriginalSize,
    orderValue: openOrderValueSortKey,
    price: openOrderPrice,
  });
}

export function sortTradeHistoryRows(
  rows: ReadonlyArray<AccountFillRow>,
  ordering: AccountActivityOrdering | null,
): ReadonlyArray<AccountFillRow> {
  return sortWithSpecification(rows, ordering, {
    time: (row) => row.fill.timestamp,
    market: (row) => row.marketLabel,
    direction: (row) => row.fill.directionLabel,
    price: (row) => row.fill.price,
    size: (row) => row.fill.size,
    tradeValue: (row) => row.fill.tradeValue,
    fee: (row) => row.fill.totalFee,
    closedPnl: accountFillNetClosedPnl,
  });
}

export function sortFundingHistoryRows(
  rows: ReadonlyArray<AccountFundingRow>,
  ordering: AccountActivityOrdering | null,
): ReadonlyArray<AccountFundingRow> {
  return sortWithSpecification(rows, ordering, {
    time: (row) => row.event.time,
    market: (row) => row.marketLabel,
    size: (row) => row.event.absSize,
    side: (row) => row.event.positionSide,
    payment: (row) => row.event.payment,
    rate: (row) => row.event.rate,
  });
}

export function sortOrderHistoryRows(
  rows: ReadonlyArray<AccountHistoricalOrderRow>,
  ordering: AccountActivityOrdering | null,
): ReadonlyArray<AccountHistoricalOrderRow> {
  return sortWithSpecification(rows, ordering, {
    time: (row) => row.order.statusTimestamp,
    type: (row) => row.order.orderType,
    market: (row) => row.marketLabel,
    direction: accountActivityDirectionLabel,
    size: (row) => row.order.size,
    filledSize: (row) => row.order.filledSize,
    orderValue: (row) => row.order.orderValue,
    price: (row) => row.order.limitPrice,
    status: (row) => presentAccountOrderStatus(row).status,
    orderId: (row) => row.order.oid,
  });
}
