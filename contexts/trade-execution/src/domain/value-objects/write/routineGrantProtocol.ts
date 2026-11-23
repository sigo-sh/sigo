import { z } from "zod";

import { DecimalStringSchema, safeBN } from "@sigla/shared-kernel/server";

import { ROUTINE_AUTO_TRADE_BUDGET_BOUNDS } from "../../entities/routineAutoTrade";

/**
 * `PUT /routine-grants/:routineId` 的请求体（SIG-91，ADR-0320 §7）：开「允许自动下单」并给预算（十进制串，规范化去尾零；在
 * `ROUTINE_AUTO_TRADE_BUDGET_BOUNDS` 内）。关掉走 `DELETE`。
 */
export const RoutineGrantRequestSchema = z.strictObject({
  budgetUsd: DecimalStringSchema.refine(
    (value) =>
      safeBN(value).gte(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.min) &&
      safeBN(value).lte(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.max),
    {
      message: `must be in [${ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.min}, ${ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.max}]`,
    },
  ).transform((value) => safeBN(value).toFixed()),
});

export type RoutineGrantRequest = z.output<typeof RoutineGrantRequestSchema>;
