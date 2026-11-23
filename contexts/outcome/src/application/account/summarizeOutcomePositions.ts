/**
 * Outcome 持仓摘要（SIGLA-2166，浏览页「Your outcomes」条 + 详情/Surface 复用）：
 * 把账户的 outcome 持仓折成「行数 / 合计估值 / 合计未实现盈亏」。
 *
 * 纯函数、React-free；金额全程 BigNumber。任一行缺 mark（`positionValue` / `pnl` 为 null，
 * 实时市场数据未到）时对应合计为 null —— **不把未知当 0**，壳据此印真实缺失位。
 */
import BigNumber from "bignumber.js";

import type { OutcomePosition } from "./projectOutcomePositions";

export interface OutcomePositionsSummary {
  /** 持仓行数。 */
  readonly count: number;
  /** 合计估值（`Position Value` 之和）；任一行缺值 → null。 */
  readonly value: BigNumber | null;
  /** 合计未实现盈亏；任一行缺值 → null。 */
  readonly pnl: BigNumber | null;
}

export function summarizeOutcomePositions(
  positions: ReadonlyArray<OutcomePosition>,
): OutcomePositionsSummary {
  let value: BigNumber | null = new BigNumber(0);
  let pnl: BigNumber | null = new BigNumber(0);
  for (const position of positions) {
    if (value !== null) {
      value = position.positionValue === null ? null : value.plus(position.positionValue);
    }
    if (pnl !== null) {
      pnl = position.pnl === null ? null : pnl.plus(position.pnl);
    }
  }
  return { count: positions.length, value, pnl };
}
