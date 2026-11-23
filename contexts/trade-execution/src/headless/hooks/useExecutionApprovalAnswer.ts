// 交易审批的结算入口（ADR-0320 §5）：审批按 `ApprovalRef.authority` 归属不同 Worker；`authority = "execution"` 的卡（venue 写）直连执行环境答。
// 返回一个答复函数而非 mutation：线程里整条线程共用一个答复 mutation（按审批 id 认卡），由调用方（bot 的 `useAnswerApproval`）按 authority 分派。
import type { ApprovalStatus } from "@sigla/approval-protocol";

import {
  answerExecutionApproval,
  ApprovalAnswerError,
} from "../../infrastructure/client/approvalApi";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import type { OwnerSessionRef } from "../../infrastructure/client/tradeExecutionRuntime";
import { useTradeExecutionRuntime } from "../providers/tradeExecutionRuntimeSlot";

export function useExecutionApprovalAnswer(
  session: OwnerSessionRef | null | undefined,
): (approvalId: string, approved: boolean) => Promise<ApprovalStatus> {
  const runtime = useTradeExecutionRuntime();
  return (approvalId, approved) =>
    withOwnerSession(runtime, session, {
      run: (origin, accessToken) =>
        answerExecutionApproval(origin, accessToken, approvalId, approved),
      error: (kind) =>
        new ApprovalAnswerError(kind === "session_invalid" ? "session_invalid" : "unknown"),
      isSessionInvalid: (error) =>
        error instanceof ApprovalAnswerError && error.failure === "session_invalid",
    });
}
