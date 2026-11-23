import { DECIMAL_PATTERN, safeBN } from "@sigla/shared-kernel/server";

import { ROUTINE_AUTO_TRADE_BUDGET_BOUNDS } from "../../entities/routineAutoTrade";

// Routine「允许自动下单」表单草稿（SIGLA-1835，两壳同一套）：开关 + 预算输入框。校验与服务端 `RoutineAutoTradeRequestSchema`
// 同界（[$10, $10,000,000]），提交载荷 = `{ budgetUsd }`（规范化去尾零）或 null（关）。

export interface AutoTradeDraft {
  readonly enabled: boolean;
  /** 输入框原文（USD）。 */
  readonly budget: string;
}

export type AutoTradeBudgetError = "invalid" | "below_min" | "above_max";

/** 开着时预算不合法的原因；关着 / 合法为 null。空串也算 `invalid`（开了就必须给预算）。 */
export function autoTradeBudgetError(draft: AutoTradeDraft): AutoTradeBudgetError | null {
  if (!draft.enabled) return null;
  const text = draft.budget.trim();
  // 形状与服务端 `DecimalStringSchema` 同一条正则（前导零 / 科学计数 / 空串都不收），负数另拒
  if (!DECIMAL_PATTERN.test(text) || text.startsWith("-")) return "invalid";
  const value = safeBN(text);
  if (value.lt(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.min)) return "below_min";
  if (value.gt(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.max)) return "above_max";
  return null;
}

/** 草稿 → 写入载荷；不合法回 undefined（表单不可提交）。 */
export function autoTradeOf(
  draft: AutoTradeDraft,
): { readonly budgetUsd: string } | null | undefined {
  if (!draft.enabled) return null;
  if (autoTradeBudgetError(draft) !== null) return undefined;
  return { budgetUsd: safeBN(draft.budget.trim()).toFixed() };
}

/** 已有 Routine 的现值 → 草稿（没开时预算框留空）。 */
export function autoTradeDraftOf(
  autoTrade: { readonly budgetUsd: string } | null | undefined,
): AutoTradeDraft {
  return autoTrade == null
    ? { enabled: false, budget: "" }
    : { enabled: true, budget: autoTrade.budgetUsd };
}
