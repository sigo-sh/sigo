import type { UIMessage } from "ai";

import { callKey } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel";

import type { ApprovalThreadIndex, ConnectorApprovalReceipt } from "../connectorApprovalThread";

// 测试替身：核心 `approvalIndexOf` 的最小等价物（回执取消息 metadata 的 `approvalReceipts`，每张审批第一次出卡的 tool 调用）。
export function approvalIndexOf(messages: readonly UIMessage[]): ApprovalThreadIndex {
  const receipts = new Map<string, ConnectorApprovalReceipt>();
  const firstCall = new Map<string, string>();
  for (const message of messages) {
    const metadata = message.metadata;
    const list = isRecord(metadata) ? metadata["approvalReceipts"] : undefined;
    if (Array.isArray(list)) {
      for (const item of list as ConnectorApprovalReceipt[]) receipts.set(item.approvalId, item);
    }
    for (const part of message.parts) {
      if (!("toolCallId" in part) || !("output" in part)) continue;
      const output: unknown = part.output;
      const approvalId = isRecord(output) ? output["approvalId"] : undefined;
      if (typeof approvalId === "string" && !firstCall.has(approvalId)) {
        firstCall.set(approvalId, callKey(message.id, part.toolCallId));
      }
    }
  }
  return { receipts, firstCall };
}
