import type { ModelErrorCode, RunFailureReason, RunStatus } from "@sigla/agent-tooling";

// Run 怎么停下的 → 状态 + 失败原因（SIGLA-1646 的 8 值封闭集合）。harness 无关：adapter 先把自己的结束
// 原因翻成 `RunStop`，归一只在这里做一次。

export type RunStop =
  /** 正常答完。 */
  | { readonly kind: "completed" }
  /** 用户取消（或排队中被撤回）。 */
  | { readonly kind: "aborted" }
  /** 模型调用失败，已归一成错误码。 */
  | { readonly kind: "model_error"; readonly code: ModelErrorCode }
  /** 中断恢复预算用尽；`lastModelError` = 最后一次可重试错误（如限流），没有则视为超时。 */
  | { readonly kind: "interrupted"; readonly lastModelError: ModelErrorCode | null }
  /** 一个 Run 的 tool 调用超过上限（SIGLA-1643，每 Run ≤ 12 次）。 */
  | { readonly kind: "tool_budget" }
  /** 托管模式下平台额度在 Run 中途用完：下一次模型调用前停下（ADR-0239 §4）。 */
  | { readonly kind: "allowance_exhausted" }
  /** 其余：hook 抛错、内存熔断、协议拒绝等平台侧问题。 */
  | { readonly kind: "internal" };

export type SettledRunStatus = Exclude<RunStatus, "running">;

export function settleRunStop(stop: RunStop): {
  readonly status: SettledRunStatus;
  readonly failureReason: RunFailureReason | null;
} {
  switch (stop.kind) {
    case "completed":
      return { status: "succeeded", failureReason: null };
    case "aborted":
      return { status: "cancelled", failureReason: "cancelled" };
    case "model_error":
      return { status: "failed", failureReason: failureForModelError(stop.code) };
    case "interrupted":
      return {
        status: "failed",
        failureReason:
          stop.lastModelError === null ? "timeout" : failureForModelError(stop.lastModelError),
      };
    case "tool_budget":
      return { status: "failed", failureReason: "tool_budget_exceeded" };
    case "allowance_exhausted":
      return { status: "failed", failureReason: "allowance_exhausted" };
    case "internal":
      return { status: "failed", failureReason: "internal" };
  }
}

/** 本 Run 的助手回复（壳从消息里取数，SIGLA-2086）。 */
export interface RunReply {
  /** 最后一个 tool 调用之后（没调 tool 时 = 整条回复里）有非空文字。 */
  readonly answered: boolean;
  /** 调过 tool。 */
  readonly calledTools: boolean;
}

/**
 * harness 说「答完了」时的停因（SIGLA-2086）：harness 只看流有没有正常收尾，上游出错却回 200、流里没有内容就收尾时它照样报完成。
 * 依次：tool 预算被拒且没作答 ⇒ `tool_budget`；回复不明（壳没取到消息）或已作答 ⇒ `completed`；本 operation 记过模型错误且没作答 ⇒
 * 按那个错误；既没文字也没调过 tool（空回复）⇒ `upstream_error`（落 `model_error`，不新增失败原因）；只调了 tool 没收尾作答 ⇒ 仍算完成。
 */
export function completedRunStop(input: {
  readonly reply: RunReply | null;
  readonly lastModelError: ModelErrorCode | null;
  readonly budgetRejected: boolean;
}): RunStop {
  const { reply, lastModelError, budgetRejected } = input;
  if (budgetRejected && reply?.answered !== true) return { kind: "tool_budget" };
  if (reply === null || reply.answered) return { kind: "completed" };
  if (lastModelError !== null) return { kind: "model_error", code: lastModelError };
  if (!reply.calledTools) return { kind: "model_error", code: "upstream_error" };
  return { kind: "completed" };
}

/** 模型错误码落到 Run 上（CONTEXT.md「模型错误码」）：前四者同名，其余记 `model_error`。 */
export function failureForModelError(code: ModelErrorCode): RunFailureReason {
  switch (code) {
    case "invalid_key":
    case "out_of_credit":
    case "rate_limited":
    case "plan_limit_reached":
      return code;
    case "model_unavailable":
    case "upstream_error":
    case "coding_plan_key":
    case "ip_restricted":
    case "tool_unsupported":
    case "endpoint_blocked":
    case "endpoint_redirected":
    case "context_overflow":
      return "model_error";
  }
}
