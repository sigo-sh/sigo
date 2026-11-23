// 审批回执的纯函数（SIGLA-1831，ADR-0218 §3）：Think transcript 里只有写 tool 的即时输出（`awaiting_approval`），
// 结算回执存在 `approvals` 表。这里把两者拼起来——给客户端的线程快照把回执挂到结算那一刻的末条消息 metadata 上；给模型的
// 历史在同一位置插一条回执记录。线程本体（Think transcript）不改写。
import type { UIMessage } from "ai";

import { APPROVAL_RECEIPT_MESSAGE_PREFIX, type ExecutionTargetKind } from "@sigla/agent-tooling";
import { isApprovalOutcome } from "@sigla/approval-protocol";

import type { Approval } from "../entities/approval";
import {
  APPROVAL_RECEIPTS_METADATA_KEY,
  type ApprovalReceipt,
  type ApprovalView,
  type AwaitingApprovalOutput,
  type ExecutedWithinPolicyOutput,
  type WebhookApprovalContext,
} from "../value-objects/approvalProtocol";

/**
 * 写 tool 的即时输出。`duplicate` = 同一意图已有待确认的卡，复用它；`executionTargets` = 本 Run 调用过的执行端包
 * （只有 venue 写有，来源标注用，ADR-0260 §2 / ADR-0261 §9）；`taintSources` 取审批落库的污染来源（ADR-0292 §1，没污染不带键，
 * 未污染的输出形状不变）；`webhook` = webhook 来件唤起的 Run 的来件上下文（ADR-0305 §6，别的来源不带键）。
 */
export function awaitingApprovalOutput(
  approval: Approval,
  duplicate: boolean,
  executionTargets: readonly ExecutionTargetKind[] = [],
  webhook: WebhookApprovalContext | null = null,
): AwaitingApprovalOutput {
  return {
    status: "awaiting_approval",
    approvalId: approval.id,
    kind: approval.kind,
    intent: approval.intent,
    preview: approval.preview,
    reasonCodes: approval.reasonCodes,
    executionTargets,
    ...(approval.taintSources.length === 0 ? {} : { taintSources: approval.taintSources }),
    ...skillsInContextField(approval),
    ...(webhook === null ? {} : { webhook }),
    deadline: new Date(approval.deadline).toISOString(),
    duplicate,
    message:
      approval.kind === "external_write"
        ? duplicate
          ? "An identical request is already waiting for the user's confirmation; do not make it again. Nothing is written until they approve, and the outcome will appear later as an approval receipt in the conversation."
          : "The user now sees a confirmation card showing exactly what will be written and to which account. Nothing is written until they approve (they may edit some fields first); the outcome will appear later as an approval receipt in the conversation. Tell the user it is waiting for their confirmation."
        : approval.kind === "venue_write"
          ? duplicate
            ? "An identical order is already waiting for the user's confirmation; do not place it again. Nothing is traded until they approve, and the outcome will appear later as an approval receipt in the conversation."
            : "The user now sees a confirmation card with the priced order (`preview`). Nothing is traded until they approve before the deadline; the order is re-priced and checked again at that moment, and the outcome will appear later as an approval receipt in the conversation. Tell the user it is waiting for their confirmation."
          : duplicate
            ? "An identical proposal is already waiting for the user's confirmation; do not propose it again. Nothing is changed until they approve, and the outcome will appear later as an approval receipt in the conversation."
            : "The user now sees a confirmation card. Nothing is changed until they approve; the outcome will appear later as an approval receipt in the conversation. Tell the user it is waiting for their confirmation.",
  };
}

/** 在场 skill（ADR-0307 §6.3）：取审批落库的那份；没有不带键（输出形状不变）。 */
function skillsInContextField(approval: Approval): Pick<AwaitingApprovalOutput, "skillsInContext"> {
  return approval.skillsInContext.length === 0 ? {} : { skillsInContext: approval.skillsInContext };
}

/** 闸内自动档当场执行完的写 tool 即时输出（SIGLA-1833）：模型直接读结果，不等回执。 */
export function executedWithinPolicyOutput(
  approval: Approval,
  executionTargets: readonly ExecutionTargetKind[] = [],
): ExecutedWithinPolicyOutput {
  return {
    status: "executed_within_policy",
    approvalId: approval.id,
    kind: approval.kind,
    intent: approval.intent,
    preview: approval.preview,
    executionTargets,
    ...skillsInContextField(approval),
    approvalStatus: approval.status,
    result: approval.result,
    message:
      approval.kind === "external_write"
        ? approval.status === "executed"
          ? "The owner lets this bot make changes in their own account on this connection without asking, so it was done right away; `result` has the outcome. Tell the user what was done."
          : approval.status === "failed"
            ? "The owner lets this bot make changes in their own account on this connection without asking, but it was not done; `result` says why. Tell the user."
            : "It was being carried out when it was interrupted; the outcome will appear later as an approval receipt in the conversation. Do not make it again."
        : approval.status === "executed"
          ? "The order was within the user's automatic trading limits, so it was placed without asking; `result` has the outcome. Tell the user what was done."
          : approval.status === "failed"
            ? "The order was within the user's automatic trading limits, but it was not placed; `result` says why. Tell the user."
            : "The order was within the user's automatic trading limits and was being placed when it was interrupted; the outcome will appear later as an approval receipt in the conversation. Do not place it again.",
  };
}

export function toApprovalView(approval: Approval): ApprovalView {
  return {
    approvalId: approval.id,
    kind: approval.kind,
    action: approval.action,
    status: approval.status,
    deadline: new Date(approval.deadline).toISOString(),
    result: approval.result,
    resolvedAt: approval.resolvedAt,
  };
}

/** 已结算的审批 → 回执；未结算 → null。 */
export function toApprovalReceipt(approval: Approval): ApprovalReceipt | null {
  if (!isApprovalOutcome(approval.status) || approval.resolvedAt === null) return null;
  return {
    approvalId: approval.id,
    kind: approval.kind,
    action: approval.action,
    intent: approval.intent,
    status: approval.status,
    result: approval.result,
    resolvedAt: approval.resolvedAt,
    decidedBy: approval.decidedBy,
  };
}

/** 按「挂在哪条消息之后」分组的回执（按结算先后）。 */
function receiptsByAnchor(approvals: readonly Approval[]): Map<string, ApprovalReceipt[]> {
  const byAnchor = new Map<string, ApprovalReceipt[]>();
  for (const approval of approvals) {
    const receipt = toApprovalReceipt(approval);
    const anchor = approval.receiptAfterMessageId;
    if (receipt === null || anchor === null) continue;
    byAnchor.set(anchor, [...(byAnchor.get(anchor) ?? []), receipt]);
  }
  return byAnchor;
}

/**
 * 给客户端的线程：回执挂在锚点消息的 metadata 上（不新增消息——客户端提交时会把整串消息带回来，不认识的 id 会被当成
 * 客户端新写的消息）。锚点已不在线程里（压缩掉了）的回执不出。回执只认 `approvals` 表：消息上已有的同名 metadata（客户端
 * 自己写进新消息的）一律先剥掉。
 */
export function attachApprovalReceipts(
  messages: readonly UIMessage[],
  approvals: readonly Approval[],
): UIMessage[] {
  const byAnchor = receiptsByAnchor(approvals);
  return messages.map((message) => {
    const receipts = byAnchor.get(message.id);
    const metadata = message.metadata;
    const carries =
      typeof metadata === "object" &&
      metadata !== null &&
      APPROVAL_RECEIPTS_METADATA_KEY in metadata;
    if (receipts === undefined && !carries) return message;
    const { [APPROVAL_RECEIPTS_METADATA_KEY]: _forged, ...rest } = (
      typeof metadata === "object" && metadata !== null ? metadata : {}
    ) as Record<string, unknown>;
    return {
      ...message,
      metadata:
        receipts === undefined ? rest : { ...rest, [APPROVAL_RECEIPTS_METADATA_KEY]: receipts },
    };
  });
}

/**
 * 回执给模型的那段文字：说明出处（应用记录、不是用户说的）+ 意图 + 结论 + 执行结果。意图取 `approvals` 表（「带修改批准」换成了实际执行的
 * 那份，ADR-0242 不变量 10），调用搬进归档后模型只能从这里知道批的是什么。
 */
export function describeApprovalReceipt(receipt: ApprovalReceipt): string {
  const outcome: Record<ApprovalReceipt["status"], string> = {
    executed: "The user approved it and it was carried out.",
    failed: "The user approved it, but it could not be carried out; nothing was changed.",
    denied: "The user declined it; nothing was changed.",
    expired: "It expired before the user answered; nothing was changed.",
  };
  // 画像写入被用户撤销（SIGLA-2022）：服务端在执行结果上补 `undoneAt` 并把回执挂到撤销那一刻，模型据此不再重存
  const undone =
    receipt.status === "executed" &&
    typeof receipt.result === "object" &&
    receipt.result !== null &&
    typeof (receipt.result as Record<string, unknown>)["undoneAt"] === "string";
  return [
    `[Approval receipt, recorded by the app (not written by the user)] Your ${receipt.action} call (approval ${receipt.approvalId}):`,
    `Intent: ${JSON.stringify(receipt.intent)}.`,
    undone ? "It was carried out, then the user undid it." : outcome[receipt.status],
    ...(receipt.result === null ? [] : [`Result: ${JSON.stringify(receipt.result)}`]),
  ].join(" ");
}

/**
 * 给模型的历史：每张回执作为一条记录消息插在锚点之后。正在续写的末条消息之后不插（会让模型在一条「用户消息」后面接着
 * 写同一条回复），这几张留到下一轮。没有可插的回执 → null（不替换 Think 的默认转换）。
 */
export function historyWithApprovalReceipts(
  messages: readonly UIMessage[],
  approvals: readonly Approval[],
  options: { readonly continuation: boolean },
): UIMessage[] | null {
  const byAnchor = receiptsByAnchor(approvals);
  if (byAnchor.size === 0) return null;
  const last = messages.at(-1)?.id;
  let inserted = false;
  const history = messages.flatMap((message) => {
    const receipts = byAnchor.get(message.id);
    if (receipts === undefined || (options.continuation && message.id === last)) return [message];
    inserted = true;
    return [
      message,
      ...receipts.map((receipt): UIMessage => ({
        id: `${APPROVAL_RECEIPT_MESSAGE_PREFIX}${receipt.approvalId}`,
        role: "user",
        parts: [{ type: "text", text: describeApprovalReceipt(receipt) }],
      })),
    ];
  });
  return inserted ? history : null;
}
