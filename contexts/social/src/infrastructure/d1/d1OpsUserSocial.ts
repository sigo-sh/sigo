import type { DispositionKind } from "../../domain/reports/dispositions";
import type { SocialD1Session } from "./d1BlockRepository";

/** 运营台读用户 / 举报的社交侧事实（ADR-0283）：只读 SOCIAL_DB，SQL 留在 infrastructure。 */
export interface OpsReportRow {
  readonly reportId: string;
  readonly reporterId: string;
  readonly targetKind: string;
  readonly targetUserId: string | null;
  readonly targetGroupId: string | null;
  readonly targetChannelId: string | null;
  readonly targetMessageId: string | null;
  readonly reason: string;
  readonly status: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

export interface OpsReportOutcomeRow {
  readonly kind: DispositionKind;
  readonly source: "operator" | "group_staff" | "system";
  readonly actorId: string;
  readonly expiresAt: string | null;
  readonly createdAt: string;
}

interface ReportDbRow {
  readonly report_id: string;
  readonly reporter_id: string;
  readonly target_kind: string;
  readonly target_user_id: string | null;
  readonly target_group_id: string | null;
  readonly target_channel_id: string | null;
  readonly target_message_id: string | null;
  readonly reason: string;
  readonly status: string;
  readonly created_at: string;
  readonly resolved_at: string | null;
}

const REPORT_COLUMNS = `report_id, reporter_id, target_kind, target_user_id, target_group_id,
  target_channel_id, target_message_id, reason, status, created_at, resolved_at`;

function reportRowOf(row: ReportDbRow): OpsReportRow {
  return {
    reportId: row.report_id,
    reporterId: row.reporter_id,
    targetKind: row.target_kind,
    targetUserId: row.target_user_id,
    targetGroupId: row.target_group_id,
    targetChannelId: row.target_channel_id,
    targetMessageId: row.target_message_id,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

/** D1 `IN (?)` 绑定数上限的安全分块。 */
const IN_CHUNK = 90;

export function createD1OpsUserSocialReader(db: SocialD1Session) {
  return {
    /** 针对该用户的处置 ID（新 → 旧）。 */
    async dispositionIdsAgainst(userId: string, limit: number): Promise<string[]> {
      const { results } = await db
        .prepare(
          `SELECT disposition_id FROM content_dispositions WHERE target_user_id = ?
           ORDER BY created_at DESC LIMIT ?`,
        )
        .bind(userId, limit)
        .all<{ disposition_id: string }>();
      return results.map((row) => row.disposition_id);
    },
    async reportsAgainst(userId: string, limit: number): Promise<OpsReportRow[]> {
      const { results } = await db
        .prepare(
          `SELECT ${REPORT_COLUMNS} FROM content_reports WHERE target_user_id = ?
           ORDER BY created_at DESC LIMIT ?`,
        )
        .bind(userId, limit)
        .all<ReportDbRow>();
      return results.map(reportRowOf);
    },
    async reportsFiledBy(userId: string, limit: number): Promise<OpsReportRow[]> {
      const { results } = await db
        .prepare(
          `SELECT ${REPORT_COLUMNS} FROM content_reports WHERE reporter_id = ?
           ORDER BY created_at DESC LIMIT ?`,
        )
        .bind(userId, limit)
        .all<ReportDbRow>();
      return results.map(reportRowOf);
    },
    async groupCounts(userId: string): Promise<{ joined: number; owned: number }> {
      const row = await db
        .prepare(
          `SELECT COUNT(*) AS joined, SUM(CASE WHEN role = 'owner' THEN 1 ELSE 0 END) AS owned
           FROM group_memberships WHERE user_id = ?`,
        )
        .bind(userId)
        .first<{ joined: number; owned: number | null }>();
      return { joined: row?.joined ?? 0, owned: row?.owned ?? 0 };
    },
    async groupIdsOf(userId: string): Promise<string[]> {
      const { results } = await db
        .prepare("SELECT group_id FROM group_memberships WHERE user_id = ?")
        .bind(userId)
        .all<{ group_id: string }>();
      return results.map((row) => row.group_id);
    },
    /** 每条举报最近一次处置（时间升序覆盖，后写者胜）。 */
    async latestDispositionsOf(
      reportIds: readonly string[],
    ): Promise<Map<string, OpsReportOutcomeRow>> {
      const out = new Map<string, OpsReportOutcomeRow>();
      for (let index = 0; index < reportIds.length; index += IN_CHUNK) {
        const block = reportIds.slice(index, index + IN_CHUNK);
        if (block.length === 0) continue;
        const { results } = await db
          .prepare(
            `SELECT report_id, kind, source, actor_id, expires_at, created_at FROM content_dispositions
             WHERE report_id IN (${block.map(() => "?").join(",")}) ORDER BY created_at ASC`,
          )
          .bind(...block)
          .all<{
            report_id: string;
            kind: DispositionKind;
            source: OpsReportOutcomeRow["source"];
            actor_id: string;
            expires_at: string | null;
            created_at: string;
          }>();
        for (const row of results)
          out.set(row.report_id, {
            kind: row.kind,
            source: row.source,
            actorId: row.actor_id,
            expiresAt: row.expires_at,
            createdAt: row.created_at,
          });
      }
      return out;
    },
  };
}

export type OpsUserSocialReader = ReturnType<typeof createD1OpsUserSocialReader>;
