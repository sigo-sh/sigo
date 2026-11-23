import { getToolName, isToolUIPart, type UIMessage } from "ai";

import {
  callKey,
  parseSkillsInContext,
  parseTaintSources,
  type SkillInContext,
  type TaintSource,
} from "@sigla/agent-tooling";
import type { ApprovalDecider, ApprovalStatus } from "@sigla/approval-protocol";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

// connectors 的对外写确认卡读模型读的核心线程事实：线程里的审批索引（核心 `approvalIndexOf` 的产物，结构化满足这里的形状）与写 tool 即时输出的几个
// 小解码，以及「找某个写 tool 的建审批调用 → 取回执 → 归成卡的结算态」的公共骨架。connectors 不 import 核心的 `proposalModel` /
// `venueWriteCardBase`（ADR-0327 规则一）；核心侧原有两份留给 venue 写与画像卡。

/** 卡的结算态：等确认 / 完成 / 没做成 / 拒绝 / 过期。 */
export type ConnectorCardStatus = "pending" | "done" | "rejected" | "declined" | "expired";

/** 回执里本包读的部分（核心 `ApprovalReceipt` 的结构子集）。 */
export interface ConnectorApprovalReceipt {
  readonly approvalId: string;
  readonly kind: string;
  readonly action: string;
  readonly intent: unknown;
  readonly status: "executed" | "failed" | "denied" | "expired";
  readonly result: unknown;
  readonly resolvedAt: string;
  readonly decidedBy: ApprovalDecider | null;
}

/** 整条线程的审批索引：回执（状态与执行结果）+ 每张审批第一次出卡的 tool 调用。 */
export interface ApprovalThreadIndex {
  readonly receipts: ReadonlyMap<string, ConnectorApprovalReceipt>;
  readonly firstCall: ReadonlyMap<string, string>;
}

/** 写 tool part 的即时输出若带审批（`awaiting_approval` / 闸内自动档当场执行）→ 审批 id；否则 null。 */
export function writeApprovalIdOf(part: UIMessage["parts"][number]): string | null {
  if (!isToolUIPart(part) || part.state !== "output-available") return null;
  const output: unknown = part.output;
  return isRecord(output) &&
    (output["status"] === "awaiting_approval" || output["status"] === "executed_within_policy") &&
    typeof output["approvalId"] === "string"
    ? output["approvalId"]
    : null;
}

/** 写 tool 即时输出的理由码里有 `tainted_context`（上下文读过第三方文本，ADR-0220 §4 / §5）。 */
export function readThirdPartyTextOf(output: unknown): boolean {
  return (
    isRecord(output) &&
    Array.isArray(output["reasonCodes"]) &&
    output["reasonCodes"].includes("tainted_context")
  );
}

/** 写 tool 即时输出里的污染来源（ADR-0292 §1）：坏形状的项丢弃；没有这个键 → 空数组。 */
export function taintSourcesOf(output: unknown): readonly TaintSource[] {
  return isRecord(output) ? parseTaintSources(output["taintSources"]) : [];
}

/** 写 tool 即时输出里的在场 skill（ADR-0307 §6.3）：坏形状的项丢弃；没有这个键 → 空数组。 */
export function skillsInContextOutputOf(output: unknown): readonly SkillInContext[] {
  return isRecord(output) ? parseSkillsInContext(output["skillsInContext"]) : [];
}

export interface WriteCallBase<I> {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly intent: I;
  /** 建审批时的预览（原样，各卡自己解码）。 */
  readonly preview: unknown;
  readonly deadline: string | null;
  /** 闸内自动档由策略放行、没经人审：卡上不出确认按钮。 */
  readonly auto: boolean;
  readonly readThirdPartyText: boolean;
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  readonly receipt: ConnectorApprovalReceipt | null;
}

/** 一条 bot 消息里 `tool` 的建审批调用（坏意图跳过；同一张审批整条线程只在第一次出卡）。 */
export function writeCallsOf<I>(
  message: UIMessage,
  thread: ApprovalThreadIndex,
  tool: string,
  decodeIntent: (value: unknown) => I | null,
): WriteCallBase<I>[] {
  const calls: WriteCallBase<I>[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || getToolName(part) !== tool) continue;
    const approvalId = writeApprovalIdOf(part);
    if (approvalId === null) continue;
    if (thread.firstCall.get(approvalId) !== callKey(message.id, part.toolCallId)) continue;
    const output = part.output as Record<string, unknown>;
    const intent = decodeIntent(output["intent"]);
    if (intent === null) continue;
    const auto = output["status"] === "executed_within_policy";
    if (!auto && typeof output["deadline"] !== "string") continue;
    calls.push({
      toolCallId: part.toolCallId,
      approvalId,
      intent,
      preview: output["preview"],
      deadline: auto ? null : (output["deadline"] as string),
      auto,
      readThirdPartyText: readThirdPartyTextOf(output),
      taintSources: taintSourcesOf(output),
      skillsInContext: skillsInContextOutputOf(output),
      receipt:
        thread.receipts.get(approvalId) ??
        (auto ? (inlineReceiptOf(tool, approvalId, output) ?? null) : null),
    });
  }
  return calls;
}

/** 闸内自动执行的即时输出 → 回执形状（只认已结算的 executed / failed）。 */
function inlineReceiptOf(
  tool: string,
  approvalId: string,
  output: Readonly<Record<string, unknown>>,
): ConnectorApprovalReceipt | undefined {
  const status = output["approvalStatus"] as ApprovalStatus;
  if (status !== "executed" && status !== "failed") return undefined;
  return {
    approvalId,
    kind: "external_write",
    action: tool,
    intent: output["intent"],
    status,
    result: output["result"],
    resolvedAt: "",
    // 闸内自动执行：策略放行
    decidedBy: "policy",
  };
}

/** 回执 → 卡的结算态 + 失败码（坏形状的执行结果按「没做成 / internal」，不猜做成了）。 */
export function settledOf<F extends string>(
  receipt: ConnectorApprovalReceipt,
  failureCodes: readonly F[],
): {
  readonly status: Exclude<ConnectorCardStatus, "pending">;
  readonly failure?: F | "internal";
  /** 执行结果原样（ok 的才有意义）。 */
  readonly result: Readonly<Record<string, unknown>> | null;
} {
  const result = isRecord(receipt.result) ? receipt.result : null;
  switch (receipt.status) {
    case "denied":
      return { status: "declined", result: null };
    case "expired":
      return { status: "expired", result: null };
    case "executed":
      return result?.["ok"] === true
        ? { status: "done", result }
        : { status: "rejected", failure: "internal", result };
    case "failed":
      return {
        status: "rejected",
        failure: isOneOf(failureCodes, result?.["error"]) ? result["error"] : "internal",
        result,
      };
  }
}
