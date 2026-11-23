// 实时表（TWAP 三子表 / Chase 两子表）的表头排序规格：列 id → 排序值。
//
// 与 `accountActivityOrdering` 的历史表同一套比较核（`sortAccountActivityRows`：金融数值走
// BigNumber.comparedTo、缺值恒置后、同值保持来源顺序），列口径对齐官方 HL 表头
// （`docs/spikes/hl-account-panel-columns/FINDINGS.md`「排序」「各 tab 列」）。
// 这几张表的排序不进两壳共用的偏好契约（壳侧会话内状态），故列集只在此发布、不参与偏好解析。
//
// 行形状是结构化的最小依赖：壳的行视图模型只要带上来源实体（perps `TwapOrder` / spot
// `SpotTwapOrder` / 成交 / Chase 会话）与筛选身份里的 `marketLabel` 即可直接排序。
import type { ChaseOrder, Fill, TwapOrder } from "@sigla/perps";
import type { SpotTwapFill, SpotTwapOrder } from "@sigla/spot";
import type { ChaseMarket, ChaseSession } from "@sigla/trading-kernel";

import {
  BALANCE_SORT_COLUMNS,
  FUNDING_HISTORY_SORT_COLUMNS,
  OPEN_ORDER_SORT_COLUMNS,
  ORDER_HISTORY_SORT_COLUMNS,
  OUTCOME_SORT_COLUMNS,
  POSITION_SORT_COLUMNS,
  sortAccountActivityRows,
  TRADE_HISTORY_SORT_COLUMNS,
  type AccountActivityOrdering,
  type AccountActivitySortValue,
} from "./accountActivityOrdering";

type SortSpecification<T> = Readonly<Record<string, (row: T) => AccountActivitySortValue>>;

function sortBySpecification<T>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering,
  specification: SortSpecification<T>,
): ReadonlyArray<T> {
  const valueOf = specification[ordering.column];
  return valueOf ? sortAccountActivityRows(rows, ordering.direction, valueOf) : rows;
}

/** 布尔列（Reduce Only / Randomize）按 No < Yes 排。 */
function flag(value: boolean): number {
  return value ? 1 : 0;
}

// —— TWAP ——

type TwapOrderSortFields =
  | "size"
  | "executedSize"
  | "averagePrice"
  | "startTime"
  | "createdTime"
  | "totalMinutes"
  | "status"
  | "statusLabel"
  | "randomize";

/** TWAP 母单行（Active / History 共用）：perps 带 reduce-only 与触发价 / 止价，spot 读模型不发布这三项。 */
export type TwapOrderSortRow =
  | {
      readonly type: "perps";
      readonly marketLabel: string;
      readonly twap: Pick<
        TwapOrder,
        TwapOrderSortFields | "reduceOnly" | "triggerPrice" | "stopPrice"
      >;
    }
  | {
      readonly type: "spot";
      readonly marketLabel: string;
      readonly twap: Pick<SpotTwapOrder, TwapOrderSortFields>;
    };

/** TWAP 子单成交行：perps 复用 `Fill`，spot 是 `SpotTwapFill`（无 Closed PNL、费用按成交 token 计）。 */
export type TwapFillSortRow =
  | {
      readonly type: "perps";
      readonly marketLabel: string;
      readonly fill: Pick<
        Fill,
        | "timestamp"
        | "directionLabel"
        | "price"
        | "size"
        | "tradeValue"
        | "totalFee"
        | "netClosedPnl"
      >;
    }
  | {
      readonly type: "spot";
      readonly marketLabel: string;
      readonly fill: Pick<
        SpotTwapFill,
        "timestamp" | "isBuy" | "price" | "size" | "notional" | "fee"
      >;
    };

/** Active 子表；Reduce Only / Terminate 不可排（官方无 chevron），故不在列集内。 */
export const TWAP_ACTIVE_SORT_COLUMNS = [
  "market",
  "size",
  "executedSize",
  "averagePrice",
  "runningTime",
  "triggerPrice",
  "maxMinPrice",
  "creationTime",
] as const;

export const TWAP_HISTORY_SORT_COLUMNS = [
  "time",
  "market",
  "totalSize",
  "executedSize",
  "averagePrice",
  "totalRuntime",
  "triggerPrice",
  "maxMinPrice",
  "reduceOnly",
  "randomize",
  "status",
] as const;

export const TWAP_FILL_SORT_COLUMNS = [
  "time",
  "market",
  "direction",
  "price",
  "size",
  "tradeValue",
  "fee",
  "closedPnl",
] as const;

/** 已结束的 TWAP 状态：运行时长取实际值（事件时刻 − 起始时刻）。 */
const ENDED_TWAP_STATUSES: ReadonlySet<string> = new Set([
  "finished",
  "terminated",
  "stopped",
  "error",
]);

/**
 * TWAP History「Total Runtime」秒数（官方 `HH:MM:SS`）：已结束且有事件时刻的取实际运行时长
 * （HL `twapHistory.time` − `state.timestamp`；官方样例终止单 `00:01:08`），其余取设定总时长。
 * 实测见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`「TWAP」。
 * `time` 只到秒、`timestamp` 到毫秒：起始时刻先截到整秒再相减（两端同精度）；时钟漂移导致的负值仍按 0 收口；
 * 直接毫秒相减 floor 会把起始亚秒吃成「少 1 秒」（SIGLA-1138：twapId 18633 官方 44s）。
 */
export function twapHistoryRuntimeSeconds(twap: {
  readonly status: string;
  readonly startTime: number;
  readonly createdTime?: number | undefined;
  readonly totalMinutes: number;
}): number {
  if (twap.createdTime !== undefined && ENDED_TWAP_STATUSES.has(twap.status)) {
    // eslint-disable-next-line no-restricted-syntax -- 时间（毫秒 → 整秒）取整，不涉及金融量。
    return Math.max(0, Math.floor(twap.createdTime / 1000) - Math.floor(twap.startTime / 1000));
  }
  return twap.totalMinutes * 60;
}

/** 母单的触发价 / 止价：只有 perps 读模型发布（spot `SpotTwapOrder` 不带，按缺值置后）。 */
function twapTriggerPrice(row: TwapOrderSortRow): AccountActivitySortValue {
  return row.type === "perps" ? row.twap.triggerPrice : undefined;
}

function twapStopPrice(row: TwapOrderSortRow): AccountActivitySortValue {
  return row.type === "perps" ? row.twap.stopPrice : undefined;
}

export function sortTwapActiveRows<T extends TwapOrderSortRow>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering,
): ReadonlyArray<T> {
  return sortBySpecification<T>(rows, ordering, {
    market: (row) => row.marketLabel,
    size: (row) => row.twap.size,
    executedSize: (row) => row.twap.executedSize,
    averagePrice: (row) => row.twap.averagePrice,
    // 已跑时长 = now − startTime：各行同减一个 now，序只由起始时刻决定（越早越长）。
    runningTime: (row) => -row.twap.startTime,
    triggerPrice: twapTriggerPrice,
    maxMinPrice: twapStopPrice,
    creationTime: (row) => row.twap.startTime,
  });
}

export function sortTwapHistoryRows<T extends TwapOrderSortRow>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering,
): ReadonlyArray<T> {
  return sortBySpecification<T>(rows, ordering, {
    time: (row) => row.twap.createdTime ?? row.twap.startTime,
    market: (row) => row.marketLabel,
    totalSize: (row) => row.twap.size,
    executedSize: (row) => row.twap.executedSize,
    averagePrice: (row) => row.twap.averagePrice,
    totalRuntime: (row) => twapHistoryRuntimeSeconds(row.twap),
    triggerPrice: twapTriggerPrice,
    maxMinPrice: twapStopPrice,
    // 现货无 reduce-only 语义（HL `twap.r` 恒 false），按 No 排。
    reduceOnly: (row) => flag(row.type === "perps" && row.twap.reduceOnly),
    randomize: (row) => flag(row.twap.randomize),
    status: (row) => row.twap.statusLabel,
  });
}

export function sortTwapFillRows<T extends TwapFillSortRow>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering,
): ReadonlyArray<T> {
  return sortBySpecification<T>(rows, ordering, {
    time: (row) => row.fill.timestamp,
    market: (row) => row.marketLabel,
    direction: (row) =>
      row.type === "perps" ? row.fill.directionLabel : row.fill.isBuy ? "Buy" : "Sell",
    price: (row) => row.fill.price,
    size: (row) => row.fill.size,
    tradeValue: (row) => (row.type === "perps" ? row.fill.tradeValue : row.fill.notional),
    fee: (row) => (row.type === "perps" ? row.fill.totalFee : row.fill.fee),
    // 现货子单没有 Closed PNL（单元格印缺值），置后。
    closedPnl: (row) => (row.type === "perps" ? row.fill.netClosedPnl : null),
  });
}

// —— Chase ——

export interface ChaseSortRow {
  readonly session: Pick<
    ChaseSession<ChaseMarket>,
    "market" | "boundaryPrice" | "reduceOnly" | "createdAt"
  >;
  readonly order: Pick<
    ChaseOrder,
    | "totalSize"
    | "filledSize"
    | "averageFillPrice"
    | "completionPercent"
    | "totalRuntimeMs"
    | "status"
  >;
}

/** Active 子表；Terminate 不可排（官方无 chevron）。 */
export const CHASE_ACTIVE_SORT_COLUMNS = [
  "market",
  "size",
  "executedSize",
  "averagePrice",
  "maxDistance",
  "completed",
  "reduceOnly",
  "creationTime",
] as const;

export const CHASE_HISTORY_SORT_COLUMNS = [
  "time",
  "market",
  "totalSize",
  "executedSize",
  "averagePrice",
  "totalRuntime",
  "reduceOnly",
  "status",
] as const;

export function sortChaseActiveRows<T extends ChaseSortRow>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering,
): ReadonlyArray<T> {
  return sortBySpecification<T>(rows, ordering, {
    market: (row) => row.session.market.displayName,
    size: (row) => row.order.totalSize,
    executedSize: (row) => row.order.filledSize,
    averagePrice: (row) => row.order.averageFillPrice,
    maxDistance: (row) => row.session.boundaryPrice,
    completed: (row) => row.order.completionPercent,
    reduceOnly: (row) => flag(row.session.reduceOnly),
    creationTime: (row) => row.session.createdAt,
  });
}

export function sortChaseHistoryRows<T extends ChaseSortRow>(
  rows: ReadonlyArray<T>,
  ordering: AccountActivityOrdering,
): ReadonlyArray<T> {
  return sortBySpecification<T>(rows, ordering, {
    time: (row) => row.session.createdAt,
    market: (row) => row.session.market.displayName,
    totalSize: (row) => row.order.totalSize,
    executedSize: (row) => row.order.filledSize,
    averagePrice: (row) => row.order.averageFillPrice,
    totalRuntime: (row) => row.order.totalRuntimeMs,
    reduceOnly: (row) => flag(row.session.reduceOnly),
    // `completed` < `stopped`，与单元格 Finished < Terminated 同序。
    status: (row) => row.order.status,
  });
}

/** 各表可排序的列 id（对齐官方表头 chevron；壳的列定义与排序入口照此枚举，不各自写列名）。 */
export interface AccountActivitySortColumns {
  readonly balances: typeof BALANCE_SORT_COLUMNS;
  readonly positions: typeof POSITION_SORT_COLUMNS;
  readonly outcomes: typeof OUTCOME_SORT_COLUMNS;
  readonly openOrders: typeof OPEN_ORDER_SORT_COLUMNS;
  readonly tradeHistory: typeof TRADE_HISTORY_SORT_COLUMNS;
  readonly fundingHistory: typeof FUNDING_HISTORY_SORT_COLUMNS;
  readonly orderHistory: typeof ORDER_HISTORY_SORT_COLUMNS;
  readonly twapActive: typeof TWAP_ACTIVE_SORT_COLUMNS;
  readonly twapHistory: typeof TWAP_HISTORY_SORT_COLUMNS;
  readonly twapFills: typeof TWAP_FILL_SORT_COLUMNS;
  readonly chaseActive: typeof CHASE_ACTIVE_SORT_COLUMNS;
  readonly chaseHistory: typeof CHASE_HISTORY_SORT_COLUMNS;
}

export const ACCOUNT_ACTIVITY_SORT_COLUMNS: AccountActivitySortColumns = {
  balances: BALANCE_SORT_COLUMNS,
  positions: POSITION_SORT_COLUMNS,
  outcomes: OUTCOME_SORT_COLUMNS,
  openOrders: OPEN_ORDER_SORT_COLUMNS,
  tradeHistory: TRADE_HISTORY_SORT_COLUMNS,
  fundingHistory: FUNDING_HISTORY_SORT_COLUMNS,
  orderHistory: ORDER_HISTORY_SORT_COLUMNS,
  twapActive: TWAP_ACTIVE_SORT_COLUMNS,
  twapHistory: TWAP_HISTORY_SORT_COLUMNS,
  twapFills: TWAP_FILL_SORT_COLUMNS,
  chaseActive: CHASE_ACTIVE_SORT_COLUMNS,
  chaseHistory: CHASE_HISTORY_SORT_COLUMNS,
};
