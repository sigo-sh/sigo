import type { SocialD1Session } from "./d1BlockRepository";

/** 访问日志条目的「About」：举报 / 申诉的对象（由条目现查，不是日志列，ADR-0283 §7，SIGLA-2347）。 */
export type OpsAccessAbout =
  | {
      readonly kind: "report";
      readonly targetKind: "dm_message" | "group_message" | "user" | "group";
      readonly targetUserId: string | null;
      readonly targetGroupId: string | null;
      readonly groupOwnerId: string | null;
    }
  | {
      readonly kind: "appeal";
      readonly appellantId: string;
      readonly groupId: string | null;
      readonly dispositionKind: string;
      readonly dispositionAt: string;
      readonly expiresAt: string | null;
    };

/** 运营台访问日志读 SOCIAL_DB 的举报 / 申诉（壳不直读 social 的表）。 */
export interface OpsAccessSubjects {
  /** 「关于这个人」的举报与申诉 ID（他是被举报对象 / 申诉人），每类至多 `limit` 条，新 → 旧。 */
  resourcesAbout(userId: string, limit: number): Promise<readonly string[]>;
  /** 一批举报 / 申诉的 About，键 = `report:<id>` / `appeal:<id>`。 */
  aboutOf(
    reportIds: readonly string[],
    appealIds: readonly string[],
  ): Promise<ReadonlyMap<string, OpsAccessAbout>>;
}

interface ReportAboutRow {
  readonly report_id: string;
  readonly target_kind: Extract<OpsAccessAbout, { kind: "report" }>["targetKind"];
  readonly target_user_id: string | null;
  readonly target_group_id: string | null;
  readonly owner_id: string | null;
}

interface AppealAboutRow {
  readonly appeal_id: string;
  readonly appellant_id: string;
  readonly group_id: string | null;
  readonly kind: string;
  readonly created_at: string;
  readonly expires_at: string | null;
}

export function createD1OpsAccessSubjects(db: SocialD1Session): OpsAccessSubjects {
  return {
    async resourcesAbout(userId, limit) {
      const [reports, appeals] = await Promise.all([
        db
          .prepare(
            `SELECT report_id AS id FROM content_reports WHERE target_user_id = ?
             ORDER BY created_at DESC LIMIT ?`,
          )
          .bind(userId, limit)
          .all<{ id: string }>(),
        db
          .prepare(
            `SELECT appeal_id AS id FROM content_appeals WHERE appellant_id = ?
             ORDER BY created_at DESC LIMIT ?`,
          )
          .bind(userId, limit)
          .all<{ id: string }>(),
      ]);
      return [...reports.results, ...appeals.results].map((row) => row.id);
    },

    async aboutOf(reportIds, appealIds) {
      const [reports, appeals] = await Promise.all([
        reportIds.length === 0
          ? { results: [] as ReportAboutRow[] }
          : db
              .prepare(
                `SELECT r.report_id, r.target_kind, r.target_user_id, r.target_group_id, d.owner_id
                 FROM content_reports r LEFT JOIN group_directory d ON d.group_id = r.target_group_id
                 WHERE r.report_id IN (SELECT value FROM json_each(?))`,
              )
              .bind(JSON.stringify(reportIds))
              .all<ReportAboutRow>(),
        appealIds.length === 0
          ? { results: [] as AppealAboutRow[] }
          : db
              .prepare(
                `SELECT a.appeal_id, a.appellant_id, COALESCE(a.group_id, d.target_group_id) AS group_id,
                   d.kind, d.created_at, d.expires_at
                 FROM content_appeals a JOIN content_dispositions d ON d.disposition_id = a.disposition_id
                 WHERE a.appeal_id IN (SELECT value FROM json_each(?))`,
              )
              .bind(JSON.stringify(appealIds))
              .all<AppealAboutRow>(),
      ]);
      const out = new Map<string, OpsAccessAbout>();
      for (const row of reports.results)
        out.set(`report:${row.report_id}`, {
          kind: "report",
          targetKind: row.target_kind,
          targetUserId: row.target_user_id,
          targetGroupId: row.target_group_id,
          groupOwnerId: row.owner_id,
        });
      for (const row of appeals.results)
        out.set(`appeal:${row.appeal_id}`, {
          kind: "appeal",
          appellantId: row.appellant_id,
          groupId: row.group_id,
          dispositionKind: row.kind,
          dispositionAt: row.created_at,
          expiresAt: row.expires_at,
        });
      return out;
    },
  };
}
