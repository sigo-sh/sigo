// 处置记录的 D1 adapter（SIG-42，从壳的 `routes/social/dispositions.ts` 搬来）：写 `content_dispositions`、
// 读群目录投影的来源（复核范围的判据在 domain）、列 / 关仍生效的社交撤权处置（SIG-23，从运营台路由搬来）。
import type { DispositionStore } from "../../application/moderation/dispositionRecords";
import type { SocialD1Session } from "./d1BlockRepository";
import { createD1ModerationAppealRepository } from "./d1ModerationAppeals";

export function createD1DispositionStore(db: SocialD1Session): DispositionStore {
  const appeals = createD1ModerationAppealRepository(db);
  return {
    insert: (disposition) => appeals.insertDisposition(disposition),
    async activeSocialSuspensionIds(userId) {
      const { results } = await db
        .prepare(
          `SELECT disposition_id FROM content_dispositions
           WHERE target_user_id = ? AND kind = 'social_suspend' AND revoked_at IS NULL`,
        )
        .bind(userId)
        .all<{ readonly disposition_id: string }>();
      return results.map((row) => row.disposition_id);
    },
    markRevoked: (input) => appeals.markDispositionRevoked(input),
    async groupOriginOf(groupId) {
      const row = await db
        .prepare("SELECT origin FROM group_directory WHERE group_id=?")
        .bind(groupId)
        .first<{ readonly origin: string }>();
      return row?.origin ?? null;
    },
  };
}
