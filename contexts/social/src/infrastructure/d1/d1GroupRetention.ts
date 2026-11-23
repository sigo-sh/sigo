import type { GroupRetentionRegistry } from "../../application/group/management/groupRetention";
import type { SocialD1Session } from "./d1BlockRepository";

export function createD1GroupRetention(db: SocialD1Session): GroupRetentionRegistry {
  return {
    async expiredUserGroups(cutoff, limit) {
      const rows = await db
        .prepare(
          `SELECT group_id FROM group_directory
           WHERE origin = 'user' AND archived_at IS NOT NULL AND archived_at <= ?
           ORDER BY archived_at
           LIMIT ?`,
        )
        .bind(cutoff, limit)
        .all<{ group_id: string }>();
      return rows.results.map((row) => ({ groupId: row.group_id }));
    },
    async forgetGroup(groupId) {
      await db.prepare("DELETE FROM group_directory WHERE group_id = ?").bind(groupId).run();
      await db.prepare("DELETE FROM group_memberships WHERE group_id = ?").bind(groupId).run();
    },
  };
}
