/**
 * 持仓表的 All / Profit / Loss 筛选（ticket 04）。
 *
 * **为什么必须客户端筛**：官方**没有任何按盈亏筛选的服务端参数**（`sortBy=CASHPNL` 是排序不是过滤）
 * ⇒ 要让筛选诚实，就必须握全集——这也正是 `fetchPositions` 坚持续拉全量的原因之一。
 *
 * 与组件分文件：筛选是纯逻辑（可单测、Fast Refresh 友好），不是渲染。
 */
import type { PredictionPosition } from "@sigla/prediction";

export type PositionFilter = "All" | "Profit" | "Loss";

export const POSITION_FILTERS: readonly PositionFilter[] = ["All", "Profit", "Loss"];

/**
 * 在**全集**上筛（非当前页）。
 *
 * 判据用读模型的 `isProfit` 派生——**组件里不对 DTO 裸算**，盈亏口径全仓只有一处
 * （entity 的 `cashPnl >= 0`，与行内盈亏配色同源，两处口径不会打架）。
 */
export function filterPositions(
  positions: readonly PredictionPosition[],
  filter: PositionFilter,
): readonly PredictionPosition[] {
  if (filter === "All") return positions;
  return positions.filter((position) =>
    filter === "Profit" ? position.isProfit : !position.isProfit,
  );
}
