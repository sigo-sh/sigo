import type { UIMessage } from "ai";

import {
  APPROVAL_AUTHORITIES,
  APPROVAL_DECIDERS,
  APPROVAL_OUTCOMES,
  type ApprovalAuthority,
  type ApprovalDecider,
  type ApprovalOutcome,
  type ApprovalStatus,
} from "@sigla/approval-protocol";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { callKey } from "./callKey";
import { parseSkillsInContext, type SkillInContext } from "./skillVocab";
import { parseTaintSources, type TaintSource } from "./taintSource";
import { getToolName, isToolUIPart } from "./toolParts";
import { EXECUTION_TARGETS, type ExecutionTargetKind } from "./writeOriginVocab";

// 确认卡读模型的投影原语（ADR-0327 §2「核心按 cardKind 分派」，SIG-234 从核心 `proposalModel` / `venueWriteCardBase` 抽出）：线程里的审批回执、
// 「每张审批第一次出卡的 tool 调用」索引、写 tool 即时输出的几个小解码，以及「找某个写 tool 的建审批调用 → 取回执 → 归成卡的结算态」的公共骨架。
// 各能力（核心的画像 / 提案、trade-execution 的 venue 写、routines 的 Routine 提案、connectors 的授予……）用它们在自己的门里发布卡片读模型，
// 两壳按 tool / 卡片 kind 分派渲染。纯函数，两壳与 Worker 共用。

/** 审批回执挂在线程消息 metadata 上的键（数组，按结算先后；服务端在结算那一刻挂在末条消息上）。 */
export const APPROVAL_RECEIPTS_METADATA_KEY = "approvalReceipts";

/** 一张审批的结算回执（线程里读回的形状；`kind` 是持有能力声明的审批种类）。 */
export interface ApprovalThreadReceipt {
  readonly approvalId: string;
  readonly kind: string;
  /** 提出它的写 tool 名。 */
  readonly action: string;
  readonly intent: unknown;
  readonly status: ApprovalOutcome;
  /** executed / failed 的执行结果；拒绝 / 过期为 null。 */
  readonly result: unknown;
  readonly resolvedAt: string;
  /** 谁结算的（SIGLA-2475）：两壳据此在卡上标「已在 Telegram 批准 / 拒绝」；过期 / 未知（旧回执）为 null。 */
  readonly decidedBy: ApprovalDecider | null;
}

function decodeReceipt(value: unknown): ApprovalThreadReceipt | null {
  if (
    !isRecord(value) ||
    typeof value["approvalId"] !== "string" ||
    typeof value["action"] !== "string" ||
    typeof value["resolvedAt"] !== "string" ||
    typeof value["kind"] !== "string" ||
    value["kind"] === "" ||
    !isOneOf(APPROVAL_OUTCOMES, value["status"])
  )
    return null;
  return {
    approvalId: value["approvalId"],
    kind: value["kind"],
    action: value["action"],
    intent: value["intent"],
    status: value["status"],
    result: value["result"] ?? null,
    resolvedAt: value["resolvedAt"],
    // 旧回执没有这个字段；不认识的结算端按未知处理
    decidedBy: isOneOf(APPROVAL_DECIDERS, value["decidedBy"]) ? value["decidedBy"] : null,
  };
}

/** 一条消息 metadata 上挂的回执（坏形状逐条跳过）。 */
export function receiptsOn(message: UIMessage): ApprovalThreadReceipt[] {
  const metadata = message.metadata;
  if (!isRecord(metadata)) return [];
  const list = metadata[APPROVAL_RECEIPTS_METADATA_KEY];
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) => {
    const receipt = decodeReceipt(item);
    return receipt === null ? [] : [receipt];
  });
}

/** 整条线程的审批索引：回执（确认卡据此定状态）+ 每张审批第一次出卡的 tool 调用（同一意图被重复提议、服务端复用同一张审批时只出这一张）。 */
export interface ApprovalThreadIndex {
  readonly receipts: ReadonlyMap<string, ApprovalThreadReceipt>;
  readonly firstCall: ReadonlyMap<string, string>;
  /** 审批 id → 结算权威（建审批的写 tool 输出里的 `authority`，ADR-0320 §5）；没带的是 bot 自己结算。 */
  readonly authorities: ReadonlyMap<string, ApprovalAuthority>;
}

/** 答一张卡该去哪个 Worker：线程里没记权威的（propose 类等）归 bot。 */
export function approvalAuthorityOf(
  thread: Pick<ApprovalThreadIndex, "authorities">,
  approvalId: string,
): ApprovalAuthority {
  return thread.authorities.get(approvalId) ?? "bot";
}

export function approvalIndexOf(messages: readonly UIMessage[]): ApprovalThreadIndex {
  const receipts = new Map<string, ApprovalThreadReceipt>();
  const firstCall = new Map<string, string>();
  const authorities = new Map<string, ApprovalAuthority>();
  for (const message of messages) {
    for (const receipt of receiptsOn(message)) receipts.set(receipt.approvalId, receipt);
    for (const part of message.parts) {
      const approvalId = awaitingApprovalIdOf(part);
      if (approvalId !== null && isToolUIPart(part) && !firstCall.has(approvalId)) {
        firstCall.set(approvalId, callKey(message.id, part.toolCallId));
        const authority = isRecord(part.output) ? part.output["authority"] : undefined;
        if (isOneOf(APPROVAL_AUTHORITIES, authority)) authorities.set(approvalId, authority);
      }
    }
  }
  return { receipts, firstCall, authorities };
}

/**
 * 写 tool part 的即时输出若带审批（`awaiting_approval`；闸内自动档当场执行的 `executed_within_policy`；画像 tool 当场写完的 `saved` /
 * `not_saved`）→ 审批 id；否则 null。只有建审批的写 tool 会在输出里同时带这几个状态与 `approvalId`。
 */
export function awaitingApprovalIdOf(part: UIMessage["parts"][number]): string | null {
  if (!isToolUIPart(part) || part.state !== "output-available") return null;
  const output: unknown = part.output;
  return isRecord(output) &&
    (output["status"] === "awaiting_approval" ||
      output["status"] === "executed_within_policy" ||
      output["status"] === "saved" ||
      output["status"] === "not_saved") &&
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

/** 写 tool 即时输出里的污染来源（ADR-0292 §1）：坏形状的项丢弃；没有这个键（没污染 / 老服务端）→ 空数组。 */
export function taintSourcesOf(output: unknown): readonly TaintSource[] {
  return isRecord(output) ? parseTaintSources(output["taintSources"]) : [];
}

/** 写 tool 即时输出里的在场 skill（ADR-0307 §6.3）：坏形状的项丢弃；没有这个键（没有 / 老服务端）→ 空数组。 */
export function skillsInContextOutputOf(output: unknown): readonly SkillInContext[] {
  return isRecord(output) ? parseSkillsInContext(output["skillsInContext"]) : [];
}

/**
 * 写 tool 即时输出里的来源执行端（SIGLA-2208，ADR-0260 §2 / ADR-0261 §9）：只认封闭清单，坏形状按没用过。老服务端没有这个键 → 空数组。
 */
export function executionTargetsOf(output: unknown): readonly ExecutionTargetKind[] {
  if (!isRecord(output) || !Array.isArray(output["executionTargets"])) return [];
  return (output["executionTargets"] as readonly unknown[]).filter(
    (item): item is ExecutionTargetKind => isOneOf(EXECUTION_TARGETS, item),
  );
}

/**
 * 写卡的结算态：
 * - `pending`：等用户确认；
 * - `done`：做成了（逐笔 / 逐腿结论看各卡的结果）；
 * - `rejected`：批准了但没做成（被拒 / 重跑闸不过 / 结果不明），原因在 `failure`；
 * - `declined` / `expired`：用户拒绝 / 过期没答。
 */
export type ApprovalCardStatus = "pending" | "done" | "rejected" | "declined" | "expired";

/** 一条写 tool 的建审批调用：意图（各卡自己解码）+ 即时输出里的共用事实 + 回执。 */
export interface ApprovalCallBase<I> {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly intent: I;
  /** 建审批时的预览（原样，各卡自己解码）。 */
  readonly preview: unknown;
  readonly deadline: string | null;
  /** 闸内自动档由策略放行、没经人审：卡上不出确认按钮。 */
  readonly auto: boolean;
  readonly readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：卡上列「本次读过：…」；老服务端 / 没污染为空。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 本 Run 调用过的执行端包（SIGLA-2208，ADR-0260 §2 / ADR-0261 §9）。 */
  readonly executionTargets: readonly ExecutionTargetKind[];
  /** 即时输出原样（各卡读自己的附加字段）。 */
  readonly output: Readonly<Record<string, unknown>>;
  readonly receipt: ApprovalThreadReceipt | null;
}

/**
 * 一条 bot 消息里 `tool` 的建审批调用（坏意图跳过；同一张审批整条线程只在第一次出卡）。闸内自动执行的取即时输出里的结论当回执，种类记 `kind`。
 */
export function approvalCallsOf<I>(
  message: UIMessage,
  thread: ApprovalThreadIndex,
  tool: string,
  kind: string,
  decodeIntent: (value: unknown) => I | null,
): ApprovalCallBase<I>[] {
  const calls: ApprovalCallBase<I>[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || getToolName(part) !== tool) continue;
    const approvalId = awaitingApprovalIdOf(part);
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
      executionTargets: executionTargetsOf(output),
      output,
      receipt:
        thread.receipts.get(approvalId) ??
        (auto ? (inlineReceiptOf(tool, kind, approvalId, output) ?? null) : null),
    });
  }
  return calls;
}

/** 闸内自动执行的即时输出 → 回执形状（只认已结算的 executed / failed）。 */
function inlineReceiptOf(
  tool: string,
  kind: string,
  approvalId: string,
  output: Readonly<Record<string, unknown>>,
): ApprovalThreadReceipt | undefined {
  const status = output["approvalStatus"] as ApprovalStatus;
  if (status !== "executed" && status !== "failed") return undefined;
  return {
    approvalId,
    kind,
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
export function approvalSettledOf<F extends string>(
  receipt: Pick<ApprovalThreadReceipt, "status" | "result">,
  failureCodes: readonly F[],
): {
  readonly status: Exclude<ApprovalCardStatus, "pending">;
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

/** 挂在这条消息之后的 `tool` 回执（按结算先后）。 */
export function toolReceiptsOf(message: UIMessage, tool: string): ApprovalThreadReceipt[] {
  return receiptsOn(message).filter((receipt) => receipt.action === tool);
}
