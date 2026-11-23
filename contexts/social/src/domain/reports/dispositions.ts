// 处置记录与申诉的读模型 / 纯规则（ADR-0282 §5，ADR-0283 §5 §7，SIGLA-2311）。
// 处置 = 一次可申诉动作（删 / 标待审 / 禁言 / 移出 / 封禁 / 社交撤权）；申诉每个处置限一次、7 天内提出。
// 自建群 staff 的处置由本群 admin 复核；运营处置与系统处置由运营复核，且复核人不能是原处置人。
import type { ReportReason } from "../social.types";
import type { GroupNoticeView } from "../value-objects/groupProtocol";

export const APPEAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** 运营申诉答复时限（ADR-0282 §5：72 小时）。 */
export const OPS_APPEAL_SLA_MS = 72 * 60 * 60 * 1000;
/** 申诉理由上限（ADR-0282 §5；服务端 `POST /appeals` 同值校验），壳的输入框与计数照它。 */
export const APPEAL_MESSAGE_MAX_LENGTH = 1000;

export const DISPOSITION_KINDS = [
  "message_remove",
  "message_hold",
  "member_timeout",
  "member_kick",
  "member_ban",
  "social_suspend",
] as const;
export type DispositionKind = (typeof DISPOSITION_KINDS)[number];

export type DispositionSource = "operator" | "group_staff" | "system";
export type AppealReviewScope = "ops" | "group";
export type AppealStatus = "open" | "accepted" | "rejected";

export interface ContentDisposition {
  readonly dispositionId: string;
  readonly reportId: string | null;
  readonly source: DispositionSource;
  readonly reviewScope: AppealReviewScope;
  readonly kind: DispositionKind;
  readonly targetUserId: string | null;
  readonly targetGroupId: string | null;
  readonly targetChannelId: string | null;
  readonly targetSeq: number | null;
  readonly targetMessageId: string | null;
  readonly actorId: string;
  readonly actorRole: string | null;
  readonly reason: ReportReason | "automod" | "social_suspension";
  readonly detail: string | null;
  readonly expiresAt: string | null;
  readonly evidenceJson: string | null;
  readonly appealable: boolean;
  readonly createdAt: string;
  readonly revokedAt: string | null;
  readonly revokedBy: string | null;
  readonly falsePositive: boolean;
}

export interface ContentAppeal {
  readonly appealId: string;
  readonly dispositionId: string;
  readonly appellantId: string;
  readonly reviewScope: AppealReviewScope;
  readonly groupId: string | null;
  readonly originalActorId: string;
  readonly status: AppealStatus;
  readonly message: string;
  readonly reviewerId: string | null;
  readonly decisionReason: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly slaDueAt: string;
  readonly misjudged: boolean;
}

/** 处置的申诉截止时刻（7 天内；已撤销 / 不可申诉返回 null）。 */
export function appealDeadlineAt(disposition: ContentDisposition): string | null {
  if (!disposition.appealable || disposition.revokedAt !== null) return null;
  return new Date(Date.parse(disposition.createdAt) + APPEAL_WINDOW_MS).toISOString();
}

/**
 * 处置通知上的申诉状态（SIGLA-2329，handoff「处置通知带申诉期限与状态」）：
 * `available` = 还能申诉（7 天内）；`expired` = 过了 7 天没申诉；`open` / `accepted` / `rejected` = 已申诉及结果；
 * `unavailable` = 这类处置不能申诉。服务端算好下发，壳只按它选文案。
 */
export type GroupNoticeAppealStatus =
  "available" | "expired" | "unavailable" | "open" | "accepted" | "rejected";

export function groupNoticeAppealOf(
  notice: { readonly appealable: boolean; readonly createdAt: string },
  appeal: Pick<ContentAppeal, "status"> | null,
  now: string,
): { readonly appealDeadline: string | null; readonly appealStatus: GroupNoticeAppealStatus } {
  if (!notice.appealable) return { appealDeadline: null, appealStatus: "unavailable" };
  const createdMs = Date.parse(notice.createdAt);
  const appealDeadline = Number.isFinite(createdMs)
    ? new Date(createdMs + APPEAL_WINDOW_MS).toISOString()
    : null;
  if (appeal !== null) return { appealDeadline, appealStatus: appeal.status };
  return {
    appealDeadline,
    appealStatus: appealDeadline !== null && now < appealDeadline ? "available" : "expired",
  };
}

export function appealWindowOpen(disposition: ContentDisposition, now: string): boolean {
  const deadline = appealDeadlineAt(disposition);
  return deadline !== null && now < deadline;
}

/** 收益 / 风险口径的通知种类 → 处置动作。 */
export function dispositionKindOfNotice(kind: GroupNoticeView["kind"]): DispositionKind {
  if (kind === "message_removed") return "message_remove";
  if (kind === "message_held") return "message_hold";
  if (kind === "timeout") return "member_timeout";
  if (kind === "kick") return "member_kick";
  if (kind === "ban") return "member_ban";
  return "social_suspend";
}

/** 系统（AutoMod）处置没有 D1 处置行时，用群通知合成可申诉的处置。 */
export function dispositionFromNotice(
  notice: GroupNoticeView,
  input: { readonly groupId: string; readonly userId: string },
): ContentDisposition {
  return {
    dispositionId: notice.noticeId,
    reportId: null,
    source: "system",
    reviewScope: "ops",
    kind: dispositionKindOfNotice(notice.kind),
    targetUserId: input.userId,
    targetGroupId: input.groupId,
    targetChannelId: notice.channelId,
    targetSeq: notice.seq,
    targetMessageId: null,
    actorId: "automod",
    actorRole: null,
    reason: notice.reason === "automod" ? "automod" : (notice.reason as ReportReason),
    detail: null,
    expiresAt: notice.expiresAt,
    evidenceJson: null,
    appealable: notice.appealable,
    createdAt: notice.createdAt,
    revokedAt: null,
    revokedBy: null,
    falsePositive: false,
  };
}

/** 自建群申诉复核资格：正常复核 / 复议自己的处置 / 无权。 */
export type GroupAppealReviewAccess = "review" | "reconsider" | "none";

/**
 * 自建群申诉的复核分配（ADR-0282 §5，SIGLA-2329）：优先分给非处置人的 admin（owner 也算）；
 * 处置人自己看不到、也审不了——**唯一例外**是 owner 做的处置且群里没有其他 admin：owner 复议自己的处置
 * （`reconsider`，壳标「Reconsider your own action」，申诉人侧提示可举报群到 Sigla）。
 * `otherAdminExists` = 除处置人外还有 admin / owner。
 */
export function groupAppealReviewAccess(input: {
  readonly originalActorId: string;
  readonly reviewerId: string;
  readonly reviewerRole: "owner" | "admin";
  readonly otherAdminExists: boolean;
}): GroupAppealReviewAccess {
  if (input.originalActorId !== input.reviewerId) return "review";
  return input.reviewerRole === "owner" && !input.otherAdminExists ? "reconsider" : "none";
}

/**
 * 复核人资格。运营：不能是原处置人（按 operatorId 比；系统处置无原处置人）。
 * 自建群：见 {@link groupAppealReviewAccess}——`groupAccess` 由路由按本群角色现算后传入；不传按「不能是原处置人」。
 */
export function appealReviewerAllowed(
  appeal: ContentAppeal,
  reviewerId: string,
  groupAccess?: GroupAppealReviewAccess,
): boolean {
  if (appeal.reviewScope === "ops")
    return appeal.originalActorId === "automod" || appeal.originalActorId !== reviewerId;
  if (groupAccess !== undefined) return groupAccess !== "none";
  return appeal.originalActorId !== reviewerId;
}

/** 一次处置落库前的入参（ID 由调用方给：群通知 / 撤权通知已有 ID 时沿用，申诉凭它找处置）。 */
export interface DispositionDraft {
  readonly dispositionId: string;
  readonly reportId: string | null;
  readonly source: DispositionSource;
  readonly reviewScope: AppealReviewScope;
  readonly kind: DispositionKind;
  readonly targetUserId: string | null;
  readonly targetGroupId: string | null;
  readonly targetChannelId: string | null;
  readonly targetSeq: number | null;
  readonly targetMessageId: string | null;
  readonly actorId: string;
  readonly actorRole: string | null;
  readonly reason: ReportReason | "automod" | "social_suspension";
  readonly detail: string | null;
  readonly expiresAt: string | null;
  readonly evidenceJson: string | null;
  readonly now: string;
}

/** 新处置：恒可申诉、未撤销、非误判。 */
export function dispositionOf(draft: DispositionDraft): ContentDisposition {
  return {
    dispositionId: draft.dispositionId,
    reportId: draft.reportId,
    source: draft.source,
    reviewScope: draft.reviewScope,
    kind: draft.kind,
    targetUserId: draft.targetUserId,
    targetGroupId: draft.targetGroupId,
    targetChannelId: draft.targetChannelId,
    targetSeq: draft.targetSeq,
    targetMessageId: draft.targetMessageId,
    actorId: draft.actorId,
    actorRole: draft.actorRole,
    reason: draft.reason,
    detail: draft.detail,
    expiresAt: draft.expiresAt,
    evidenceJson: draft.evidenceJson,
    appealable: true,
    createdAt: draft.now,
    revokedAt: null,
    revokedBy: null,
    falsePositive: false,
  };
}

/** 群内处置的复核范围：自建群（origin=user）归本群 admin，其余（含群目录还没投影到）归运营。 */
export function groupDispositionReviewScope(origin: string | null): AppealReviewScope {
  return origin === "user" ? "group" : "ops";
}
