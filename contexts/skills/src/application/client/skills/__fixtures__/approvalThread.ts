import { isToolUIPart, type UIMessage } from "ai";

import { callKey } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel";

import { skillWriteApprovalIdOf, type SkillApprovalThread } from "../skillApprovalThread";

// 测试替身：核心 `approvalIndexOf` 的最小等价物（回执取消息 metadata 的 `approvalReceipts`，每张审批第一次出卡的 tool 调用）。
// 真实索引在 `@sigla/bot`；契约由 apps/bot 的集成测试（线程里出卡 / 回执）守。
export function approvalIndexOf(messages: readonly UIMessage[]): SkillApprovalThread {
  const receipts = new Map<string, { status: string; result: unknown }>();
  const firstCall = new Map<string, string>();
  for (const message of messages) {
    const metadata = message.metadata;
    const list = isRecord(metadata) ? metadata["approvalReceipts"] : undefined;
    if (Array.isArray(list)) {
      for (const item of list as unknown[]) {
        if (isRecord(item) && typeof item["approvalId"] === "string") {
          receipts.set(item["approvalId"], {
            status: String(item["status"]),
            result: item["result"],
          });
        }
      }
    }
    for (const part of message.parts) {
      const approvalId = skillWriteApprovalIdOf(part);
      if (approvalId !== null && isToolUIPart(part) && !firstCall.has(approvalId)) {
        firstCall.set(approvalId, callKey(message.id, part.toolCallId));
      }
    }
  }
  return { receipts, firstCall };
}
