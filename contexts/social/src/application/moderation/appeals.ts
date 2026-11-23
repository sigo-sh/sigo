// 举报认领与申诉用例（ADR-0282 §5，ADR-0283 §5 §7，SIGLA-2311）。
// 认证 / 角色由路由层判；这里只守业务不变量：认领冲突、7 天窗口、每处置一次、换人复核、成立即撤销并打误判标。
import { newUlid } from "@sigla/shared-kernel";

import {
  appealReviewerAllowed,
  appealWindowOpen,
  OPS_APPEAL_SLA_MS,
  type ContentAppeal,
  type ContentDisposition,
  type GroupAppealReviewAccess,
} from "../../domain/reports/dispositions";
import type { ContentReportRepository } from "./contentReports";

export type ClaimReportError = "REPORT_NOT_FOUND" | "REPORT_CLOSED" | "REPORT_CLAIMED";
export type SubmitAppealError =
  "NOT_TARGET" | "APPEAL_WINDOW_CLOSED" | "APPEAL_EXISTS" | "DISPOSITION_REVOKED";
export type ResolveAppealError = "APPEAL_NOT_FOUND" | "APPEAL_CLOSED" | "APPEAL_REVIEWER_CONFLICT";

export async function claimReport(
  reports: Pick<ContentReportRepository, "claim">,
  input: { readonly reportId: string; readonly operatorId: string; readonly now: string },
): Promise<ClaimReportError | null> {
  const result = await reports.claim(input);
  if (result === "not_found") return "REPORT_NOT_FOUND";
  if (result === "closed") return "REPORT_CLOSED";
  if (result === "claimed") return "REPORT_CLAIMED";
  return null;
}

export interface SubmitAppealInput {
  readonly disposition: ContentDisposition;
  readonly appellantId: string;
  readonly message: string;
  readonly now: string;
  /** 来自群通知的申诉：通知本身已证明「这条处置通知发给本人」。 */
  readonly fromNotice: boolean;
}

export async function submitAppeal(
  deps: {
    readonly appeals: {
      readonly insertAppeal: (appeal: ContentAppeal) => Promise<void>;
      readonly findAppealByDisposition: (dispositionId: string) => Promise<ContentAppeal | null>;
    };
  },
  input: SubmitAppealInput,
): Promise<{ readonly appeal: ContentAppeal } | { readonly error: SubmitAppealError }> {
  const disposition = input.disposition;
  if (disposition.targetUserId !== null && disposition.targetUserId !== input.appellantId)
    return { error: "NOT_TARGET" };
  if (disposition.targetUserId === null && !input.fromNotice) return { error: "NOT_TARGET" };
  if (disposition.revokedAt !== null) return { error: "DISPOSITION_REVOKED" };
  if (!appealWindowOpen(disposition, input.now)) return { error: "APPEAL_WINDOW_CLOSED" };
  const existing = await deps.appeals.findAppealByDisposition(disposition.dispositionId);
  if (existing !== null) return { error: "APPEAL_EXISTS" };
  const appeal: ContentAppeal = {
    appealId: newUlid(),
    dispositionId: disposition.dispositionId,
    appellantId: input.appellantId,
    reviewScope: disposition.reviewScope,
    groupId: disposition.targetGroupId,
    originalActorId: disposition.actorId,
    status: "open",
    message: input.message,
    reviewerId: null,
    decisionReason: null,
    createdAt: input.now,
    decidedAt: null,
    slaDueAt: new Date(Date.parse(input.now) + OPS_APPEAL_SLA_MS).toISOString(),
    misjudged: false,
  };
  await deps.appeals.insertAppeal(appeal);
  return { appeal };
}

export async function resolveAppeal(
  deps: {
    readonly appeals: {
      readonly findAppeal: (appealId: string) => Promise<ContentAppeal | null>;
      readonly resolveAppeal: (input: {
        readonly appealId: string;
        readonly status: "accepted" | "rejected";
        readonly reviewerId: string;
        readonly decisionReason: string;
        readonly now: string;
      }) => Promise<ContentAppeal | null>;
      readonly markDispositionRevoked: (input: {
        readonly dispositionId: string;
        readonly revokedBy: string;
        readonly falsePositive: boolean;
        readonly now: string;
      }) => Promise<void>;
      readonly notifyAppealResult: (appeal: ContentAppeal) => Promise<void>;
    };
    /** 申诉成立时撤销原处置（群 DO / 社交撤权）；返回是否真的回滚了原动作。 */
    readonly revoke: (disposition: ContentDisposition, appeal: ContentAppeal) => Promise<boolean>;
  },
  input: {
    readonly appealId: string;
    readonly decision: "accepted" | "rejected";
    readonly reviewerId: string;
    readonly reason: string;
    readonly now: string;
    readonly disposition: ContentDisposition;
    /** 自建群复核：路由按本群角色算好的复核资格（SIGLA-2329）。 */
    readonly groupAccess?: GroupAppealReviewAccess;
  },
): Promise<
  | { readonly appeal: ContentAppeal; readonly revoked: boolean }
  | { readonly error: ResolveAppealError }
> {
  const appeal = await deps.appeals.findAppeal(input.appealId);
  if (appeal === null) return { error: "APPEAL_NOT_FOUND" };
  if (appeal.status !== "open") return { error: "APPEAL_CLOSED" };
  if (!appealReviewerAllowed(appeal, input.reviewerId, input.groupAccess))
    return { error: "APPEAL_REVIEWER_CONFLICT" };

  let revoked = false;
  if (input.decision === "accepted") {
    revoked = await deps.revoke(input.disposition, appeal);
  }
  const resolved = await deps.appeals.resolveAppeal({
    appealId: input.appealId,
    status: input.decision,
    reviewerId: input.reviewerId,
    decisionReason: input.reason,
    now: input.now,
  });
  if (resolved === null) return { error: "APPEAL_NOT_FOUND" };
  if (input.decision === "accepted")
    await deps.appeals.markDispositionRevoked({
      dispositionId: appeal.dispositionId,
      revokedBy: input.reviewerId,
      falsePositive: true,
      now: input.now,
    });
  await deps.appeals.notifyAppealResult(resolved);
  return { appeal: resolved, revoked };
}
