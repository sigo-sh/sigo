/**
 * 审批结算的关键路径 span（ADR-0317 §6，SIG-60）：`bot.approval.settle` 包住一次答卡（推送到手机 → 手机批准 / 拒绝 →
 * 执行并结算），起止 = 答卡进所有者 DO → 结算落库。
 *
 * 失败定义排除用户侧：拒绝、卡已过期 / 已答、找不到卡、非手机端批准只限手机的动作、执行器报告的业务失败（如 HL 拒单）
 * 都不算失败；只有执行器内部异常 / 被打断（结果 `error: internal | interrupted`）与答卡路径抛错才算。
 */
import {
  CRITICAL_SPANS,
  traceCriticalPath,
  VERDICT_OK,
  type SpanJudge,
  type SpanVerdict,
} from "@sigla/observability";

import type { AnswerApprovalResult } from "./ApprovalService";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export function judgeApprovalAnswer(answer: AnswerApprovalResult): SpanVerdict {
  if (!answer.ok) {
    return answer.error === "not_pending"
      ? { kind: "user", outcome: "expired" }
      : { kind: "user", outcome: "abandoned" };
  }
  const { status, result } = answer.approval;
  if (status === "denied") return { kind: "user", outcome: "user_rejected" };
  if (status === "expired") return { kind: "user", outcome: "expired" };
  if (status !== "failed") return VERDICT_OK;
  const error = isRecord(result) ? result["error"] : undefined;
  return error === "internal" || error === "interrupted"
    ? { kind: "system", failure: "internal" }
    : { kind: "user", outcome: "hl_reject" };
}

const APPROVAL_JUDGE: SpanJudge<AnswerApprovalResult> = {
  onResult: judgeApprovalAnswer,
  onError: () => ({ kind: "system", failure: "internal" }),
};

/** 在 `bot.approval.settle` span 里跑一次答卡。 */
export function traceApprovalSettle(
  run: () => Promise<AnswerApprovalResult>,
): Promise<AnswerApprovalResult> {
  return traceCriticalPath(CRITICAL_SPANS.approvalSettle, {}, run, APPROVAL_JUDGE);
}
