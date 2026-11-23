import { z } from "zod";

// Run 状态与失败原因词表（ADR-0327 §1）：核心的 Run 记录与 routines 的「最近一次 Run」视图共用同一份，不各抄一遍。

/** Run 状态。 */
export const RUN_STATUSES = ["running", "succeeded", "failed", "cancelled"] as const;
/** Run 失败原因（SIGLA-1646 的 8 值 + ADR-0239 §4 的 `allowance_exhausted`）。 */
export const RUN_FAILURE_REASONS = [
  "invalid_key",
  "out_of_credit",
  "allowance_exhausted",
  "rate_limited",
  "plan_limit_reached",
  "model_error",
  "tool_budget_exceeded",
  "timeout",
  "cancelled",
  "internal",
] as const;

export const RunStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const RunFailureReasonSchema = z.enum(RUN_FAILURE_REASONS);
export type RunFailureReason = z.infer<typeof RunFailureReasonSchema>;
