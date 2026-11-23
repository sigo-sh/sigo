// 群消息举报（ADR-0282 §5，SIGLA-2306）：收票、冻结证据、写 outbox 到 SOCIAL_DB，并在第三个非新成员举报时自动待审。
// 全部在群 DO 的单线程事务里：举报的同步路径不碰 D1；回执只需群 DO 记下「这人举报过这条」。
import { newUlid } from "@sigla/shared-kernel";

import { canReadGroupChannel } from "../../../domain/group/groupChannels";
import type {
  ContentReport,
  ReportEvidenceAttachment,
  ReportMessageEvidence,
} from "../../../domain/reports/contentReports";
import {
  REPORT_DAILY_LIMIT,
  type ChannelAudience,
  type ReportReason,
} from "../../../domain/social.types";
import type { GroupMessageView } from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../../infrastructure/sqlite/sqlStorage";
import { groupReaderOf, readGroupProfileRow } from "../groupAuthority";
import { findGroupMessage } from "../groupMessages";
import { enqueueGroupProjection } from "../groupProjectionOutbox";
import { groupModerationConfig } from "../groupSendState";

export type GroupReportError =
  | "GROUP_NOT_FOUND"
  | "MESSAGE_NOT_FOUND"
  | "MESSAGE_ARCHIVED"
  | "FORBIDDEN"
  | "BAD_REQUEST"
  | "REPORT_LIMIT";

interface ReportAttachmentRow extends SqlRow {
  readonly position: number;
  readonly object_key: string;
  readonly mime: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
}

export interface GroupReportPlan {
  readonly reportId: string;
  readonly duplicate: boolean;
  readonly report: ContentReport | null;
  readonly message: GroupMessageView | null;
  readonly attachments: readonly ReportAttachmentRow[];
}

function dayOf(now: string): string {
  return now.slice(0, 10);
}

function memberTrustTierOf(storage: ChannelStorage, userId: string): string | null {
  const row = storage.sql
    .exec<{ trust_tier: string | null }>(
      "SELECT trust_tier FROM group_members WHERE user_id = ?",
      userId,
    )
    .toArray()[0];
  return row?.trust_tier ?? null;
}

function reportCountToday(storage: ChannelStorage, userId: string, now: string): number {
  return (
    storage.sql
      .exec<{ count: number }>(
        "SELECT count FROM group_report_counters WHERE reporter_id = ? AND day = ?",
        userId,
        dayOf(now),
      )
      .toArray()[0]?.count ?? 0
  );
}

function evidenceAttachmentsOf(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): readonly ReportAttachmentRow[] {
  return storage.sql
    .exec<ReportAttachmentRow>(
      `SELECT position, object_key, mime, size, width, height
       FROM group_message_attachments WHERE channel_id = ? AND seq = ? ORDER BY position`,
      channelId,
      seq,
    )
    .toArray();
}

/**
 * 第一步（只读）：判成员、消息存在性与幂等，返回新的 reportId 与待复制的图片坐标。
 * 重复举报直接带回首条举报，不复制证据。
 */
export function planGroupMessageReport(
  storage: ChannelStorage,
  input: {
    readonly reporterId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly now: string;
  },
): GroupReportPlan | { readonly error: GroupReportError } {
  if (readGroupProfileRow(storage) === null) return { error: "GROUP_NOT_FOUND" };
  // 读得到这条就能举报（SIGLA-2329）：成员，或已登录未加入的公开群访客；被封禁 / 私密群非成员没有读者身份。
  const reader = groupReaderOf(storage, input.reporterId);
  if (reader === null) return { error: "FORBIDDEN" };
  const [channel] = storage.sql
    .exec<{ audience: ChannelAudience }>(
      "SELECT audience FROM group_channels WHERE channel_id = ? AND deleted_at IS NULL",
      input.channelId,
    )
    .toArray();
  if (channel === undefined || !canReadGroupChannel(reader, channel.audience))
    return { error: "MESSAGE_NOT_FOUND" };
  const message = findGroupMessage(storage, input.channelId, input.seq);
  if (message === null) return { error: "MESSAGE_NOT_FOUND" };
  if (message.senderId === input.reporterId) return { error: "BAD_REQUEST" };
  const existing = storage.sql
    .exec<{ report_id: string }>(
      "SELECT report_id FROM group_message_reports WHERE message_id = ? AND reporter_id = ?",
      message.id,
      input.reporterId,
    )
    .toArray()[0];
  if (existing !== undefined)
    return {
      reportId: existing.report_id,
      duplicate: true,
      report: null,
      message: null,
      attachments: [],
    };
  if (reportCountToday(storage, input.reporterId, input.now) >= REPORT_DAILY_LIMIT)
    return { error: "REPORT_LIMIT" };
  return {
    reportId: newUlid(),
    duplicate: false,
    report: null,
    message,
    attachments: evidenceAttachmentsOf(storage, input.channelId, input.seq),
  };
}

/** 第二步（事务）：记收票 + 每日配额 + 举报投影，并判定是否触发自动待审。 */
export function commitGroupMessageReport(
  storage: ChannelStorage,
  input: {
    readonly reporterId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly reportId: string;
    readonly reason: ReportReason;
    readonly detail: string | null;
    readonly evidence: ReportMessageEvidence;
    readonly now: string;
    readonly nowMs: number;
  },
): { readonly autoHold: boolean } {
  return storage.transactionSync(() => {
    const message = findGroupMessage(storage, input.channelId, input.seq);
    if (message === null) return { autoHold: false };
    const trustTier = memberTrustTierOf(storage, input.reporterId) ?? "new";
    storage.sql.exec(
      `INSERT INTO group_message_reports (message_id, channel_id, reporter_id, report_id, trust_tier, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      message.id,
      input.channelId,
      input.reporterId,
      input.reportId,
      trustTier,
      input.now,
    );
    storage.sql.exec(
      `INSERT INTO group_report_counters (reporter_id, day, count) VALUES (?, ?, 1)
       ON CONFLICT (reporter_id, day) DO UPDATE SET count = count + 1`,
      input.reporterId,
      dayOf(input.now),
    );
    const report: ContentReport = {
      reportId: input.reportId,
      reporterId: input.reporterId,
      targetKind: "group_message",
      targetUserId: message.senderId,
      targetGroupId: readGroupProfileRow(storage)?.group_id ?? "",
      targetChannelId: input.channelId,
      targetMessageId: message.id,
      reason: input.reason,
      detail: input.detail,
      evidence: input.evidence,
      status: "open",
      createdAt: input.now,
      resolvedAt: null,
      resolvedBy: null,
    };
    enqueueGroupProjection(storage, { kind: "report", report, version: 1 }, input.nowMs);
    const distinct = storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM group_message_reports WHERE message_id = ? AND trust_tier <> 'new'",
        message.id,
      )
      .one();
    return { autoHold: distinct.n >= groupModerationConfig(storage).autoHoldReports };
  });
}

/** 证据副本的 R2 key（`group-evidence/<reportId>/<position>`，私有桶，不出 Worker）。 */
export function groupEvidenceKeyOf(reportId: string, position: number): string {
  return `group-evidence/${reportId}/${position}`;
}

/** 收票行视角的消息（判断是否需要复制图片 / 找原图坐标）。 */
export function groupReportAttachmentsOf(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): readonly ReportAttachmentRow[] {
  return evidenceAttachmentsOf(storage, channelId, seq);
}

/** outbox 里的举报投影：把复制结果补进证据快照。 */
export function withEvidenceAttachments(
  evidence: ReportMessageEvidence,
  attachments: readonly ReportEvidenceAttachment[],
): ReportMessageEvidence {
  return { ...evidence, attachments };
}
