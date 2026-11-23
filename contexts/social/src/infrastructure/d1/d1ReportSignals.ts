// 举报信号（ADR-0252 §4，SIGLA-2138 / 2147）：请求门槛之外，「被多人举报」也是垃圾格判据。
// 只读 SOCIAL_DB `content_reports`（跨用户数据归 D1），未处置（status = 'open'）且 target_user_id 指向这个人的举报——
// 既含直接举报用户（target_kind = 'user'），也含举报他的某条私信（target_kind = 'message'，发送者记在 target_user_id）。
import type { SocialD1Session } from "./d1BlockRepository";

export interface ReportSignalRepository {
  /** 未处置的、针对该用户（作为人 / 作为私信发送者）的举报数。处置（改 status）归运营接口。 */
  readonly openReportsAgainstUser: (userId: string) => Promise<number>;
}

export function createD1ReportSignalRepository(db: SocialD1Session): ReportSignalRepository {
  return {
    async openReportsAgainstUser(userId) {
      const row = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM content_reports
WHERE status = 'open' AND target_user_id = ?`,
        )
        .bind(userId)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },
  };
}
