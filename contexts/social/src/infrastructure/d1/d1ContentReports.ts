// SOCIAL_DB `content_reports` 适配器（ADR-0252 §8、ADR-0282 §5，SIGLA-2147 / 2306）：私信消息 / 群消息 / 用户 / 群
// 共用一张表。跨用户查询归 D1；证据 JSON 只读不索引（CONVENTIONS 约定 1 / 4）。
import type {
  ContentReportQueueEntry,
  ContentReportRepository,
  ContentReportTargetStats,
} from "../../application/moderation/contentReports";
import {
  parseReportEvidence,
  REPORT_SLA_MS,
  type ContentReport,
} from "../../domain/reports/contentReports";
import type { ReportReason } from "../../domain/social.types";
import type { SocialD1Session } from "./d1BlockRepository";

interface ReportRow {
  readonly report_id: string;
  readonly reporter_id: string;
  readonly target_kind: string;
  readonly target_user_id: string | null;
  readonly target_group_id: string | null;
  readonly target_channel_id: string | null;
  readonly target_message_id: string | null;
  readonly reason: string;
  readonly detail: string | null;
  readonly evidence_json: string | null;
  readonly status: string;
  readonly created_at: string;
  readonly resolved_at: string | null;
  readonly resolved_by: string | null;
  readonly claimed_by: string | null;
  readonly claimed_at: string | null;
  readonly group_handled_status: string | null;
  readonly group_handled_by: string | null;
  readonly group_handled_at: string | null;
  readonly reporter_number?: number;
}

const REPORT_COLUMNS =
  "report_id,reporter_id,target_kind,target_user_id,target_group_id,target_channel_id,target_message_id,reason,detail,evidence_json,status,created_at,resolved_at,resolved_by,claimed_by,claimed_at,group_handled_status,group_handled_by,group_handled_at";
const SELECT_REPORT = `SELECT ${REPORT_COLUMNS} FROM content_reports`;

/** 同目标归并键（举报人数 / 原因分布与队列聚合共用）。 */
function targetKeySql(alias: string): string {
  return `CASE ${alias}.target_kind
    WHEN 'dm_message' THEN 'dm:'||${alias}.target_channel_id||':'||${alias}.target_message_id
    WHEN 'group_message' THEN 'gm:'||${alias}.target_group_id||':'||${alias}.target_message_id
    WHEN 'user' THEN 'u:'||${alias}.target_user_id||':'||coalesce(${alias}.target_group_id,'')
    ELSE 'g:'||${alias}.target_group_id END`;
}

function toReport(row: ReportRow): ContentReport {
  return {
    reportId: row.report_id,
    reporterId: row.reporter_id,
    targetKind: row.target_kind as ContentReport["targetKind"],
    targetUserId: row.target_user_id,
    targetGroupId: row.target_group_id,
    targetChannelId: row.target_channel_id,
    targetMessageId: row.target_message_id,
    reason: row.reason as ReportReason,
    detail: row.detail,
    evidence: parseReportEvidence(row.evidence_json),
    status: row.status as ContentReport["status"],
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    claimedBy: row.claimed_by,
    claimedAt: row.claimed_at,
    groupHandledStatus:
      row.group_handled_status === "resolved" || row.group_handled_status === "dismissed"
        ? row.group_handled_status
        : null,
    groupHandledBy: row.group_handled_by,
    groupHandledAt: row.group_handled_at,
    ...(row.reporter_number === undefined ? {} : { reporterNumber: row.reporter_number }),
  };
}

/** 群 DO outbox 的举报投影也走这同一段 INSERT（幂等：report_id 冲突忽略）。 */
export async function insertContentReportRow(
  db: SocialD1Session,
  report: ContentReport,
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO content_reports
(report_id, reporter_id, target_kind, target_user_id, target_group_id, target_channel_id, target_message_id, reason, detail, evidence_json, status, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    )
    .bind(
      report.reportId,
      report.reporterId,
      report.targetKind,
      report.targetUserId,
      report.targetGroupId,
      report.targetChannelId,
      report.targetMessageId,
      report.reason,
      report.detail,
      report.evidence === null ? null : JSON.stringify(report.evidence),
      report.createdAt,
    )
    .run();
}

export function createD1ContentReportRepository(db: SocialD1Session): ContentReportRepository {
  return {
    async findDmMessageReport(reporterId, channelId, messageId) {
      const row = await db
        .prepare(
          `${SELECT_REPORT} WHERE target_kind='dm_message' AND reporter_id=? AND target_channel_id=? AND target_message_id=?`,
        )
        .bind(reporterId, channelId, messageId)
        .first<ReportRow>();
      return row === null ? null : toReport(row);
    },

    async findUserReport(reporterId, targetUserId, targetGroupId) {
      const row = await db
        .prepare(
          `${SELECT_REPORT} WHERE target_kind='user' AND reporter_id=? AND target_user_id=? AND target_group_id IS ? ORDER BY created_at ASC LIMIT 1`,
        )
        .bind(reporterId, targetUserId, targetGroupId)
        .first<ReportRow>();
      return row === null ? null : toReport(row);
    },

    async findGroupReport(reporterId, targetGroupId) {
      const row = await db
        .prepare(
          `${SELECT_REPORT} WHERE target_kind='group' AND reporter_id=? AND target_group_id=? ORDER BY created_at ASC LIMIT 1`,
        )
        .bind(reporterId, targetGroupId)
        .first<ReportRow>();
      return row === null ? null : toReport(row);
    },

    async insert(report) {
      await insertContentReportRow(db, report);
    },

    async find(reportId) {
      const row = await db
        .prepare(`${SELECT_REPORT} WHERE report_id=?`)
        .bind(reportId)
        .first<ReportRow>();
      return row === null ? null : toReport(row);
    },

    async listQueue(status, limit) {
      const { results } = await db
        .prepare(
          `${SELECT_REPORT} WHERE status=? ORDER BY
             CASE WHEN reason IN ('scam','impersonation','illegal') THEN 0 ELSE 1 END,
             created_at ASC LIMIT ?`,
        )
        .bind(status, limit)
        .all<ReportRow>();
      return results.map(toReport);
    },

    async countQueue(status) {
      const row = await db
        .prepare("SELECT COUNT(*) AS n FROM content_reports WHERE status=?")
        .bind(status)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async listQueueEntries(status, limit, offset = 0) {
      const { results } = await db
        .prepare(
          `WITH q AS (${SELECT_REPORT} WHERE status=?)
           SELECT q.*, (
             SELECT COUNT(DISTINCT x.reporter_id) FROM content_reports x
             WHERE x.status=q.status AND ${targetKeySql("x")}=${targetKeySql("q")}
           ) AS reporter_count
           FROM q ORDER BY
             CASE WHEN q.reason IN ('scam','impersonation','illegal') THEN 0 ELSE 1 END,
             q.created_at ASC, q.report_id ASC LIMIT ? OFFSET ?`,
        )
        .bind(status, limit, offset)
        .all<ReportRow & { readonly reporter_count: number }>();
      return results.map((row): ContentReportQueueEntry => {
        const report = toReport(row);
        return {
          report,
          priority:
            row.reason === "scam" || row.reason === "impersonation" || row.reason === "illegal",
          deadlineAt: new Date(Date.parse(row.created_at) + REPORT_SLA_MS).toISOString(),
          claimedBy: row.claimed_by,
          claimedAt: row.claimed_at,
          reporterCount: row.reporter_count,
        };
      });
    },

    async targetStats(report) {
      const where =
        report.targetKind === "dm_message"
          ? "target_kind='dm_message' AND target_channel_id=? AND target_message_id=?"
          : report.targetKind === "group_message"
            ? "target_kind='group_message' AND target_group_id=? AND target_message_id=?"
            : report.targetKind === "user"
              ? "target_kind='user' AND target_user_id=? AND target_group_id IS ?"
              : "target_kind='group' AND target_group_id=? AND ? IS NULL";
      const values =
        report.targetKind === "dm_message"
          ? [report.targetChannelId, report.targetMessageId]
          : report.targetKind === "group_message"
            ? [report.targetGroupId, report.targetMessageId]
            : report.targetKind === "user"
              ? [report.targetUserId, report.targetGroupId]
              : [report.targetGroupId, null];
      const { results } = await db
        .prepare(
          `SELECT reason, COUNT(*) AS count, COUNT(DISTINCT reporter_id) AS reporters
           FROM content_reports WHERE status=? AND ${where} GROUP BY reason`,
        )
        .bind(report.status, ...values)
        .all<{
          readonly reason: ReportReason;
          readonly count: number;
          readonly reporters: number;
        }>();
      const reasonCounts: Partial<Record<ReportReason, number>> = {};
      let reporterCount = 0;
      for (const row of results) {
        reasonCounts[row.reason] = row.count;
        reporterCount = Math.max(reporterCount, row.reporters);
      }
      return { reporterCount, reasonCounts } satisfies ContentReportTargetStats;
    },

    async claim(input) {
      const existing = await db
        .prepare("SELECT status, claimed_by FROM content_reports WHERE report_id=?")
        .bind(input.reportId)
        .first<{ readonly status: string; readonly claimed_by: string | null }>();
      if (existing === null) return "not_found";
      if (existing.status !== "open") return "closed";
      if (existing.claimed_by !== null && existing.claimed_by !== input.operatorId)
        return "claimed";
      if (existing.claimed_by === input.operatorId) return "ok";
      await db
        .prepare(
          `UPDATE content_reports SET claimed_by=?, claimed_at=?
           WHERE report_id=? AND status='open' AND (claimed_by IS NULL OR claimed_by=?)`,
        )
        .bind(input.operatorId, input.now, input.reportId, input.operatorId)
        .run();
      const stored = await db
        .prepare("SELECT claimed_by FROM content_reports WHERE report_id=?")
        .bind(input.reportId)
        .first<{ readonly claimed_by: string | null }>();
      return stored?.claimed_by === input.operatorId ? "ok" : "claimed";
    },

    async releaseClaim(reportId, operatorId) {
      const existing = await db
        .prepare("SELECT claimed_by FROM content_reports WHERE report_id=?")
        .bind(reportId)
        .first<{ readonly claimed_by: string | null }>();
      if (existing === null || existing.claimed_by !== operatorId) return false;
      await db
        .prepare(
          "UPDATE content_reports SET claimed_by=NULL, claimed_at=NULL WHERE report_id=? AND claimed_by=?",
        )
        .bind(reportId, operatorId)
        .run();
      return true;
    },

    async releaseClaimsOf(operatorId) {
      const { results } = await db
        .prepare(
          `UPDATE content_reports SET claimed_by=NULL, claimed_at=NULL
           WHERE claimed_by=? AND status='open' RETURNING report_id`,
        )
        .bind(operatorId)
        .all<{ readonly report_id: string }>();
      return results.length;
    },

    async listForGroup(groupId, status, limit, handledSince) {
      // 匿名编号（Reporter 1 / 2，SIGLA-2329）：同一目标在本群的全部举报按时刻编号，再按队列筛——
      // 先编号后过滤，翻到 Handled 也不变号。
      const filter =
        status === "open"
          ? "status='open' AND group_handled_at IS NULL"
          : status === "handled"
            ? "(status<>'open' OR group_handled_at IS NOT NULL) AND COALESCE(group_handled_at, resolved_at) >= ?"
            : "status=?";
      const { results } = await db
        .prepare(
          `WITH numbered AS (
             SELECT ${REPORT_COLUMNS},
               ROW_NUMBER() OVER (PARTITION BY ${targetKeySql("content_reports")}
                 ORDER BY created_at, report_id) AS reporter_number
             FROM content_reports
             WHERE target_group_id=? AND target_kind IN ('group_message','user')
           )
           SELECT * FROM numbered WHERE ${filter}
           ORDER BY
             CASE WHEN reason IN ('scam','impersonation','illegal') THEN 0 ELSE 1 END,
             created_at ${status === "handled" ? "DESC" : "ASC"} LIMIT ?`,
        )
        .bind(
          groupId,
          ...(status === "open" ? [] : status === "handled" ? [handledSince ?? ""] : [status]),
          limit,
        )
        .all<ReportRow>();
      return results.map(toReport);
    },

    async markGroupHandled(reportId, status, handledBy, now) {
      await db
        .prepare(
          `UPDATE content_reports SET group_handled_status=?, group_handled_by=?, group_handled_at=?
           WHERE report_id=? AND status='open' AND group_handled_at IS NULL`,
        )
        .bind(status, handledBy, now, reportId)
        .run();
      const row = await db
        .prepare(`${SELECT_REPORT} WHERE report_id=?`)
        .bind(reportId)
        .first<ReportRow>();
      return row === null ? null : toReport(row);
    },

    async resolve(reportId, status, resolvedBy, now) {
      const existing = await db
        .prepare("SELECT status FROM content_reports WHERE report_id=?")
        .bind(reportId)
        .first<{ status: string }>();
      if (existing === null) return null;
      if (existing.status === "open")
        await db
          .prepare(
            "UPDATE content_reports SET status=?, resolved_at=?, resolved_by=? WHERE report_id=? AND status='open'",
          )
          .bind(status, now, resolvedBy, reportId)
          .run();
      const row = await db
        .prepare(`${SELECT_REPORT} WHERE report_id=?`)
        .bind(reportId)
        .first<ReportRow>();
      return row === null ? null : toReport(row);
    },

    async countForReporterSince(reporterId, since) {
      const row = await db
        .prepare("SELECT COUNT(*) AS n FROM content_reports WHERE reporter_id=? AND created_at>=?")
        .bind(reporterId, since)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },
  };
}
