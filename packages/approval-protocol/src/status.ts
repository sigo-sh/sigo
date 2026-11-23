import { z } from "zod";

// 审批状态（ADR-0218 §3，ADR-0321 §2）：所有审批持有者共用同一套生命周期。
//
//   pending ──approve──▶ approved ──executed──▶ executed
//      │                    └──────failed─────▶ failed
//      ├──deny───▶ denied
//      └──expire─▶ expired

export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "executed",
  "failed",
  "denied",
  "expired",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);

/** 已结算（有回执）：执行完 / 执行失败 / 拒绝 / 过期。 */
export type ApprovalOutcome = Extract<ApprovalStatus, "executed" | "failed" | "denied" | "expired">;
export const APPROVAL_OUTCOMES = [
  "executed",
  "failed",
  "denied",
  "expired",
] as const satisfies readonly ApprovalOutcome[];
export const approvalOutcomeSchema = z.enum(APPROVAL_OUTCOMES);

export function isApprovalOutcome(status: ApprovalStatus): status is ApprovalOutcome {
  return (APPROVAL_OUTCOMES as readonly ApprovalStatus[]).includes(status);
}

/**
 * 投影单调前进用的序（ADR-0321 §2）：pending 0、approved 1、终态 2。客户端收到序更低的状态即丢弃（乱序到达的旧事件不回退卡片）。
 */
export const APPROVAL_STATUS_RANK: Readonly<Record<ApprovalStatus, 0 | 1 | 2>> = {
  pending: 0,
  approved: 1,
  executed: 2,
  failed: 2,
  denied: 2,
  expired: 2,
};
