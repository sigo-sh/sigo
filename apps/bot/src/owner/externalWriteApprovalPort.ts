import {
  awaitingApprovalOutput,
  executedWithinPolicyOutput,
  type Approval,
  type ApprovalRequest,
  type ApprovalService,
} from "@sigla/bot/server";
import type { ExternalWriteApprovalPort } from "@sigla/connectors/server";

// connectors 的对外写管线要审批服务做的事（`ExternalWriteApprovalPort`，ADR-0327 规则一）：由组合根用核心的 `ApprovalService` 与回执模块实现。
// 端口回的 `approval` 就是核心的 `Approval`（结构满足 `ConnectorApprovalFacts`）；模型可见的回执文字归核心的 `approvalReceipts`。

export function externalWriteApprovalPort(approvals: ApprovalService): ExternalWriteApprovalPort {
  return {
    request: (input) => approvals.request(input as ApprovalRequest),
    executeWithinPolicy: (input, onCreated) =>
      approvals.executeWithinPolicy(input as ApprovalRequest, (approval) => onCreated(approval)),
    awaitingOutput: (approval, duplicate) =>
      awaitingApprovalOutput(approval as Approval, duplicate),
    executedWithinPolicyOutput: (approval) => executedWithinPolicyOutput(approval as Approval),
  };
}
