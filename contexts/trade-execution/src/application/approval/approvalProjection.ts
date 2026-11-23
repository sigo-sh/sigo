import type { WriteApprovalReason } from "../../domain/calculators/write/writePolicyGate";
import type { ExecutionApproval } from "../../domain/entities/executionApproval";
import type { ExecutionApprovalProjection } from "../port/TradeExecutionPort";

/** 执行环境审批 → 线上投影（ADR-0321 §2）：`result` 只在 executed / failed 时有。 */
export function approvalProjectionOf(approval: ExecutionApproval): ExecutionApprovalProjection {
  return {
    ref: { authority: "execution", id: approval.id },
    kind: approval.kind,
    action: approval.action,
    intent: approval.intent,
    preview: approval.preview,
    reasonCodes: approval.reasonCodes as readonly WriteApprovalReason[],
    deadline: new Date(approval.deadline).toISOString(),
    status: approval.status,
    decidedBy: approval.decidedBy,
    result: approval.status === "executed" || approval.status === "failed" ? approval.result : null,
    version: approval.version,
  };
}
