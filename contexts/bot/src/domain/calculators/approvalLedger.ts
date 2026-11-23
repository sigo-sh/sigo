// 审批台账块（ADR-0242 不变量 9–11，修订 ADR-0218 §3）：回执锚点被压缩搬进归档后，模型改从台账块看到它；待审批卡的调用被搬走后，
// 台账块记着它的意图与 deadline。台账块是压缩那一刻的快照（存在压缩记录上），只在压缩时变化，前缀稳定。意图一律取 `approvals` 表
//（「带修改批准」会换掉表里的意图），不读 tool part。
import { z } from "zod";

import {
  approvalDeciderSchema,
  approvalOutcomeSchema,
  isApprovalOutcome,
} from "@sigla/approval-protocol";

import { APPROVAL_KINDS, type Approval, type ApprovalKind } from "../entities/approval";
import type { ApprovalReceipt } from "../value-objects/approvalProtocol";
import { describeApprovalReceipt, toApprovalReceipt } from "./approvalReceipts";

/** 台账块里回执的条数上限（按结算先后留最近的）；更早的由摘要「决定与审批」段承接。ADR-0242 §11 给台账块的预算是 1K token。 */
export const APPROVAL_LEDGER_RECEIPT_LIMIT = 5;

/** 调用已搬走、快照那一刻还没结算的审批（待确认，或已批准正在执行）。 */
export interface PendingApprovalEntry {
  readonly approvalId: string;
  readonly kind: ApprovalKind;
  readonly action: string;
  readonly intent: unknown;
  /** 过期时刻（ISO）。 */
  readonly deadline: string;
}

export interface ApprovalLedger {
  /** 锚点已搬走的回执，按结算先后，至多 {@link APPROVAL_LEDGER_RECEIPT_LIMIT} 条。 */
  readonly receipts: readonly ApprovalReceipt[];
  /** 调用已搬走的待审批项，按创建先后。 */
  readonly pending: readonly PendingApprovalEntry[];
}

export const EMPTY_APPROVAL_LEDGER: ApprovalLedger = { receipts: [], pending: [] };

/** `bot_compactions.approval_ledger_json` 的载荷：读出时校验，坏行按读失败抛（不静默当空台账，否则回执会悄悄丢）。 */
export const ApprovalLedgerSchema = z.strictObject({
  receipts: z.array(
    z.strictObject({
      approvalId: z.string(),
      kind: z.enum(APPROVAL_KINDS),
      action: z.string(),
      intent: z.unknown(),
      status: approvalOutcomeSchema,
      result: z.unknown(),
      resolvedAt: z.string(),
      // SIGLA-2475 起回执带结算端；之前落库的台账没有这个键
      decidedBy: approvalDeciderSchema.nullable().default(null),
    }),
  ),
  pending: z.array(
    z.strictObject({
      approvalId: z.string(),
      kind: z.enum(APPROVAL_KINDS),
      action: z.string(),
      intent: z.unknown(),
      deadline: z.string(),
    }),
  ),
});

/**
 * 压缩时重算台账块：上一版的回执 + 这次锚点被搬走的回执（按结算先后留最近 N 条）；还没结算的审批里，调用这次被搬走的、或上一版已在
 * 台账里的，记意图与 deadline。上一版的待审批项已结算 → 移出：回执的锚点是结算那一刻的线程末条，要么还在热尾原地可见，要么这次一起
 * 搬走、进了回执。
 */
export function nextApprovalLedger(input: {
  readonly previous: ApprovalLedger;
  /** 锚点在这次搬走的行里的已结算审批。 */
  readonly movedAnchorApprovals: readonly Approval[];
  /** 该 bot 全部还没结算的审批（待确认 / 已批准执行中，至多几张：deadline 24 h）。 */
  readonly unresolved: readonly Approval[];
  /** 这次搬走的行里的 tool 调用 id。 */
  readonly movedToolCallIds: ReadonlySet<string>;
}): ApprovalLedger {
  const receipts = new Map(input.previous.receipts.map((receipt) => [receipt.approvalId, receipt]));
  for (const approval of input.movedAnchorApprovals) {
    const receipt = toApprovalReceipt(approval);
    if (receipt !== null) receipts.set(receipt.approvalId, receipt);
  }
  const carried = new Set(input.previous.pending.map((entry) => entry.approvalId));
  return {
    receipts: [...receipts.values()]
      .sort((a, b) => (a.resolvedAt === b.resolvedAt ? 0 : a.resolvedAt < b.resolvedAt ? -1 : 1))
      .slice(-APPROVAL_LEDGER_RECEIPT_LIMIT),
    pending: input.unresolved
      .filter(
        (approval) =>
          !isApprovalOutcome(approval.status) &&
          (input.movedToolCallIds.has(approval.sourceToolCallId) || carried.has(approval.id)),
      )
      .map((approval) => ({
        approvalId: approval.id,
        kind: approval.kind,
        action: approval.action,
        intent: approval.intent,
        deadline: new Date(approval.deadline).toISOString(),
      })),
  };
}

/**
 * 台账块正文（紧跟摘要之后前置给主模型）；空台账 → null，不前置。`takenAt` = 压缩时刻：快照之后结算的，回执原地出现在线程里。
 */
export function approvalLedgerText(ledger: ApprovalLedger, takenAt: string): string | null {
  if (ledger.receipts.length === 0 && ledger.pending.length === 0) return null;
  return [
    `[Approval ledger, recorded by the app (not written by the user)] The calls and receipts of these approvals were compacted out of your context. This is a snapshot taken at ${takenAt}; anything settled after that appears later in the conversation as an approval receipt.`,
    ...(ledger.receipts.length === 0
      ? []
      : [
          "Settled (oldest first):",
          ...ledger.receipts.map(
            (receipt) => `- ${describeApprovalReceipt(receipt)} Settled at ${receipt.resolvedAt}.`,
          ),
        ]),
    ...(ledger.pending.length === 0
      ? []
      : [
          "Not settled at the snapshot (waiting for the user's confirmation, or being carried out):",
          ...ledger.pending.map(
            (entry) =>
              `- Your ${entry.action} call (approval ${entry.approvalId}). Intent: ${JSON.stringify(entry.intent)}. Deadline: ${entry.deadline}. Do not propose it again.`,
          ),
        ]),
  ].join("\n");
}
