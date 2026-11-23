// 私信审核与合规用例（ADR-0252 §8，SIGLA-2147）：举报按消息 ID + 证据快照落库、运营看上下文与撤权。
// 快照在举报那一刻冻结：正文 / 卡片 / 附件元数据 + 图片证据副本；之后发送者撤回也不影响复核。
import { newUlid } from "@sigla/shared-kernel";

import { isDmReportReason } from "../../domain/dm/dmReports";
import {
  REPORT_CONTEXT_RADIUS,
  type ContentReport,
  type ReportEvidenceAttachment,
  type ReportMessageEvidence,
} from "../../domain/reports/contentReports";
import type { ReportReason, UserId } from "../../domain/social.types";
import { REPORT_DETAIL_MAX_LENGTH } from "../../domain/socialRules";
import { isSocialSuspended } from "../../domain/socialSettings";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import { writeSocialSuspension, type SocialSettingsStore } from "../settings/socialSettings";
import { reportUser as reportUserTarget, type ContentReportRepository } from "./contentReports";
import { DmModerationError } from "./reportErrors";

export { DmModerationError } from "./reportErrors";

/** Worker 从会话 DO 取得的一条待举报消息：视图 + 私有 R2 对象坐标（坐标不出 Worker / DO）。 */
export interface DmMessageSnapshot {
  readonly message: ChannelMessageView;
  readonly attachments: readonly {
    readonly position: number;
    readonly objectKey: string;
    readonly mime: string;
    readonly size: number;
    readonly width: number | null;
    readonly height: number | null;
  }[];
}

/** 会话 DO 的审核面。上下文查询不做成员校验：只由受鉴权的运营路由调用。 */
export interface DmModerationHost {
  readonly snapshotMessage: (
    conversationId: string,
    viewerId: UserId,
    messageId: string,
  ) => Promise<DmMessageSnapshot | null>;
  readonly messageContext: (
    conversationId: string,
    messageId: string,
    radius: number,
  ) => Promise<readonly ChannelMessageView[] | null>;
  /** 把撤权镜像推给一个会话 DO 并断开该用户的在线连接（幂等）。 */
  readonly setMemberSuspended: (
    conversationId: string,
    userId: UserId,
    suspended: boolean,
    /** 撤权到期时刻（SIGLA-2345）；null = 无期限 / 解除。 */
    until: string | null,
  ) => Promise<void>;
}

/** 图片证据副本端口：举报时把原图复制到 `dm-evidence/<reportId>/...`，之后原件删除不影响证据。 */
export interface DmEvidenceStore {
  readonly preserve: (
    reportId: string,
    attachments: DmMessageSnapshot["attachments"],
  ) => Promise<readonly DmReportEvidenceAttachment[]>;
  readonly discard: (evidenceKeys: readonly string[]) => Promise<void>;
}

export type DmContentReportRepository = ContentReportRepository;

type DmContentReport = ContentReport;
type DmMessageEvidence = ReportMessageEvidence;
type DmReportEvidenceAttachment = ReportEvidenceAttachment;

/** 新举报通知团队（App Store 1.2 的 24 小时处置时限）。失败不能回滚举报本身。 */
export interface DmReportNotifier {
  readonly notify: (report: ContentReport) => Promise<void>;
}

export interface ReportDmMessageInput {
  readonly conversationId: string;
  readonly reporterId: UserId;
  readonly messageId: string;
  readonly reason: ReportReason;
  readonly detail: string | null;
  readonly now: string;
}

export interface ReportDmMessageResult {
  readonly report: ContentReport;
  /** 同一个人对同一条消息重复举报：返回首次那条，不再复制证据。 */
  readonly duplicate: boolean;
}

/**
 * 举报一条私信（先查重 → 取快照 → 复制图片证据 → 落 D1 → 通知团队）。
 * 非成员 / 消息不存在回 `MESSAGE_NOT_FOUND`；重复举报幂等。通知失败只记日志，不影响举报成功。
 */
export async function reportDmMessage(
  deps: {
    readonly host: Pick<DmModerationHost, "snapshotMessage">;
    readonly evidence: DmEvidenceStore;
    readonly reports: DmContentReportRepository;
    readonly notifier: DmReportNotifier;
    readonly log: (event: string, fields: Record<string, unknown>) => void;
  },
  input: ReportDmMessageInput,
): Promise<ReportDmMessageResult> {
  if (!isDmReportReason(input.reason)) throw new DmModerationError("INVALID_REPORT");
  if (input.detail !== null && input.detail.length > REPORT_DETAIL_MAX_LENGTH)
    throw new DmModerationError("INVALID_REPORT");
  const existing = await deps.reports.findDmMessageReport(
    input.reporterId,
    input.conversationId,
    input.messageId,
  );
  if (existing !== null) return { report: existing, duplicate: true };
  // 每人每天 20 次（ADR-0282 §5）：与用户 / 群举报同一额度口径。
  const count = await deps.reports.countForReporterSince(
    input.reporterId,
    `${input.now.slice(0, 10)}T00:00:00.000Z`,
  );
  if (count >= 20) throw new DmModerationError("REPORT_LIMIT");
  const snapshot = await deps.host.snapshotMessage(
    input.conversationId,
    input.reporterId,
    input.messageId,
  );
  if (snapshot === null) throw new DmModerationError("MESSAGE_NOT_FOUND");
  const reportId = newUlid();
  const evidenceAttachments = await deps.evidence.preserve(reportId, snapshot.attachments);
  const evidence: DmMessageEvidence = {
    messageId: snapshot.message.id,
    seq: snapshot.message.seq,
    senderId: snapshot.message.senderId,
    kind: snapshot.message.kind,
    body: snapshot.message.body,
    cardKind: snapshot.message.cardKind,
    cardRef: snapshot.message.cardRef,
    cardPayloadJson: snapshot.message.cardPayloadJson,
    replyToSeq: snapshot.message.replyToSeq,
    createdAt: snapshot.message.createdAt,
    editedAt: snapshot.message.editedAt,
    attachments: evidenceAttachments,
    reportedAt: input.now,
  };
  const report: DmContentReport = {
    reportId,
    reporterId: input.reporterId,
    targetKind: "dm_message",
    // 消息举报也记发送者，供「被多人举报」垃圾信号复用（d1ReportSignals）。
    targetUserId: snapshot.message.senderId,
    targetGroupId: null,
    targetChannelId: input.conversationId,
    targetMessageId: snapshot.message.id,
    reason: input.reason,
    detail: input.detail,
    evidence,
    status: "open",
    createdAt: input.now,
    resolvedAt: null,
    resolvedBy: null,
  };
  try {
    await deps.reports.insert(report);
  } catch (error) {
    await deps.evidence.discard(
      evidenceAttachments.flatMap((attachment) =>
        attachment.evidenceKey === null ? [] : [attachment.evidenceKey],
      ),
    );
    // 并发重复：唯一索引冲突后回读首次那条。
    const raced = await deps.reports.findDmMessageReport(
      input.reporterId,
      input.conversationId,
      input.messageId,
    );
    if (raced !== null) return { report: raced, duplicate: true };
    throw error;
  }
  try {
    await deps.notifier.notify(report);
  } catch (error) {
    deps.log("dm_report_notify_failed", {
      reportId,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  return { report, duplicate: false };
}

export interface ReportDmUserInput {
  readonly reporterId: UserId;
  readonly targetUserId: UserId;
  readonly reason: ReportReason;
  readonly detail: string | null;
  readonly now: string;
}

/**
 * 举报一个账户（SIGLA-2148 定稿：私信头部菜单 Report @handle…，目标是 `target_user_id`）。
 * 与消息举报共用 `content_reports` 与原因枚举；账户举报没有证据快照（`evidence_json` 为 NULL）。
 * 同一个人对同一目标重复举报幂等，返回首次那条。
 */
export async function reportDmUser(
  deps: {
    readonly reports: DmContentReportRepository;
    readonly notifier: DmReportNotifier;
    readonly log: (event: string, fields: Record<string, unknown>) => void;
  },
  input: ReportDmUserInput,
): Promise<ReportDmMessageResult> {
  if (!isDmReportReason(input.reason)) throw new DmModerationError("INVALID_REPORT");
  if (input.detail !== null && input.detail.length > REPORT_DETAIL_MAX_LENGTH)
    throw new DmModerationError("INVALID_REPORT");
  return reportUserTarget(deps, {
    reporterId: input.reporterId,
    targetUserId: input.targetUserId,
    targetGroupId: null,
    reason: input.reason,
    detail: input.detail,
    now: input.now,
  });
}

/**
 * 举报一个账户的入口规则（SIGLA-2148）：自己 / 不存在 / 已注销（未命名）都是 `USER_NOT_FOUND`，不泄露区别；
 * 通过后同 `reportDmUser`。`isNamed` 读不到 = 已注销或不存在。
 */
export async function reportDmAccount(
  deps: Parameters<typeof reportDmUser>[0] & {
    readonly isNamed: (userId: string) => Promise<boolean>;
  },
  input: ReportDmUserInput,
): Promise<
  | { readonly ok: true; readonly result: ReportDmMessageResult }
  | { readonly ok: false; readonly error: "USER_NOT_FOUND" }
> {
  if (input.targetUserId === input.reporterId || !(await deps.isNamed(input.targetUserId)))
    return { ok: false, error: "USER_NOT_FOUND" };
  return { ok: true, result: await reportDmUser(deps, input) };
}

/** 运营查看一条举报 + 被举报消息前后各 5 条。上下文读不到时退回空数组（证据快照仍可看）。 */
export async function readDmReportForOps(
  deps: {
    readonly host: Pick<DmModerationHost, "messageContext">;
    readonly reports: Pick<DmContentReportRepository, "find">;
  },
  reportId: string,
): Promise<{
  readonly report: ContentReport;
  readonly context: readonly ChannelMessageView[];
} | null> {
  const report = await deps.reports.find(reportId);
  if (report === null) return null;
  const context =
    report.targetChannelId !== null && report.targetMessageId !== null
      ? await deps.host.messageContext(
          report.targetChannelId,
          report.targetMessageId,
          REPORT_CONTEXT_RADIUS,
        )
      : null;
  return { report, context: context ?? [] };
}

/** 处置举报（resolved / dismissed），写处置人与时刻；已处置的重复调用原样返回。 */
export async function resolveDmReport(
  reports: DmContentReportRepository,
  reportId: string,
  status: "resolved" | "dismissed",
  resolvedBy: string,
  now: number,
): Promise<DmContentReport | null> {
  return reports.resolve(reportId, status, resolvedBy, new Date(now).toISOString());
}

/**
 * 撤销 / 恢复某人的私信权限（ADR-0252 §8）：先写 SOCIAL_DB，再把镜像推给他参与的所有会话 DO。
 * 任一会话推送失败即抛（设置已落，重试幂等），避免「DB 说封了、某个会话还能发」。
 */
export async function setDmSuspension(
  deps: {
    readonly settings: SocialSettingsStore;
    readonly conversations: (userId: UserId) => Promise<readonly string[]>;
    readonly host: Pick<DmModerationHost, "setMemberSuspended">;
  },
  userId: UserId,
  suspended: boolean,
  now: number = Date.now(),
  until: string | null = null,
): Promise<{ readonly suspended: boolean; readonly suspendedAt: string | null }> {
  const settings = await writeSocialSuspension(deps.settings, userId, suspended, now, until);
  const conversations = await deps.conversations(userId);
  await Promise.all(
    conversations.map((conversationId) =>
      deps.host.setMemberSuspended(
        conversationId,
        userId,
        suspended,
        suspended ? settings.socialSuspendedUntil : null,
      ),
    ),
  );
  return {
    suspended: isSocialSuspended(settings, now),
    suspendedAt: settings.socialSuspendedAt,
  };
}
