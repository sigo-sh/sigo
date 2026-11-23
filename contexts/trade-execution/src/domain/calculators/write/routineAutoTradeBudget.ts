import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { SubmittedExecution } from "./tradingUsage";
import { HL_MIN_ORDER_NOTIONAL_USD } from "./writePolicyGate";

// Routine 自动下单预算（ADR-0218 §5 ③，SIGLA-1835）：Routine 开「允许自动下单」时带的额度，自那次设定起累计。只算策略放行
//（闸内自动执行）的单——人审批准的不花它；口径同当日累计 notional（`tradingUsage.ts`）：提交时的报价 notional，HL 明确拒了 /
// 确定没发出的不计，结果未知按已成交保守计。余额不够下一笔即停自动写、转人审并推送。

export interface RoutineAutoTradeBudget {
  readonly budgetUsd: string;
  readonly spentUsd: string;
  /** 预算 − 已花，封底 0。 */
  readonly remainingUsd: string;
  /** 余额不足 HL $10 最小单：再小的单也自动下不了。 */
  readonly exhausted: boolean;
}

/** 一条 Routine 的交易授权现值：授权本身（预算 + 起算时刻）+ 现算的已花 / 余额。 */
export interface RoutineTradeGrantView extends RoutineAutoTradeBudget {
  readonly routineId: string;
  /** 预算起算时刻（ISO）。 */
  readonly since: string;
}

/**
 * 这次改动放宽了 Routine 的自动下单吗（ADR-0305 §6，SIGLA-2445）：从关到开，或调高预算。关掉 / 调低 / 不变都不算。webhook Routine 的放宽
 * 只认手机会话（「持有这条地址的人可以在预算内让它下单」）。
 */
export function autoTradeWidens(
  current: { readonly budgetUsd: string } | null,
  next: { readonly budgetUsd: string } | null,
): boolean {
  if (next === null) return false;
  return current === null || safeBN(next.budgetUsd).gt(safeBN(current.budgetUsd));
}

export function routineAutoTradeBudgetOf(
  budgetUsd: string,
  executions: readonly SubmittedExecution[],
): RoutineAutoTradeBudget {
  const spent = executions
    .filter((execution) => !execution.rejected)
    .reduce((sum, execution) => sum.plus(safeBN(execution.notionalUsd)), safeBN(0));
  const remaining = BigNumber.max(safeBN(budgetUsd).minus(spent), 0);
  return {
    budgetUsd,
    spentUsd: spent.toFixed(),
    remainingUsd: remaining.toFixed(),
    exhausted: remaining.lt(HL_MIN_ORDER_NOTIONAL_USD),
  };
}
