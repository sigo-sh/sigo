import type { GroupInviteIndex } from "../../application/group/access/groupInviteService";
import type { GroupProjection } from "../../application/group/groupProjectionOutbox";
import type { SocialD1Session } from "./d1BlockRepository";
import { insertContentReportRow } from "./d1ContentReports";

/** 群成员关系的只读投影（ADR-0282 §7，SIGLA-2304）：私信请求卡判断「双方同在某群」。 */
export interface GroupMembershipReader {
  readonly sharesGroup: (a: string, b: string) => Promise<boolean>;
}

/** 同群判定读 `group_memberships` 投影（群 DO 经 outbox 写入；退群即删行）。 */
export function createD1GroupMembershipReader(db: SocialD1Session): GroupMembershipReader {
  return {
    async sharesGroup(a, b) {
      if (a === b) return false;
      return (
        (await db
          .prepare(
            `SELECT 1 AS present FROM group_memberships mine
             JOIN group_memberships theirs ON theirs.group_id = mine.group_id
             WHERE mine.user_id = ? AND theirs.user_id = ? LIMIT 1`,
          )
          .bind(a, b)
          .first<{ present: number }>()) !== null
      );
    },
  };
}

/**
 * 一个人加入的群 ID（SOCIAL_DB 成员关系投影；群 DO 经 outbox 写入、退群即删）。
 * 社交撤权 / 账号注销跨群编排用它逐个通知群 DO（ADR-0282 §8，SIGLA-2305）。
 */
export async function listGroupMembershipIds(
  db: SocialD1Session,
  userId: string,
): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT group_id FROM group_memberships WHERE user_id = ? ORDER BY group_id")
    .bind(userId)
    .all<{ group_id: string }>();
  return results.map((row) => row.group_id);
}

/**
 * 邀请 token → 群 ID 的全局索引（`group_invite_index`，ADR-0279 §4）：群 DO 经 outbox 写，Worker 建链接后也立即补写一份。
 * token 一经写入不改（`ON CONFLICT DO NOTHING`），重投幂等。
 */
export function createD1GroupInviteIndex(db: SocialD1Session): GroupInviteIndex {
  return {
    async record(token, groupId) {
      await db
        .prepare(
          `INSERT INTO group_invite_index (token, group_id) VALUES (?, ?)
           ON CONFLICT (token) DO NOTHING`,
        )
        .bind(token, groupId)
        .run();
    },
    async groupIdOf(token) {
      const row = await db
        .prepare("SELECT group_id FROM group_invite_index WHERE token = ?")
        .bind(token)
        .first<{ group_id: string }>();
      return row?.group_id ?? null;
    },
  };
}

/**
 * SOCIAL_DB 群投影的写入端（ADR-0279 §4，SIGLA-2289）：`group_directory` 与 `group_memberships` 都是群 DO 经 outbox
 * 写来的可重建投影。按 version 幂等：只接受比库里新的版本，重投与乱序重试写不旧。
 */
export async function applyGroupProjection(
  db: SocialD1Session,
  projection: GroupProjection,
): Promise<void> {
  // 收件箱副本不写 D1（由 SocialGroup.alarm 直接投给本人 SocialInbox DO）。
  if (projection.kind === "inboxMembership") return;
  if (projection.kind === "report") {
    await insertContentReportRow(db, projection.report);
    return;
  }
  if (projection.kind === "inviteIndex") {
    await createD1GroupInviteIndex(db).record(projection.token, projection.groupId);
    return;
  }
  if (projection.kind === "directory") {
    await db
      .prepare(
        `INSERT INTO group_directory (group_id, name, origin, visibility, owner_id, member_count,
           created_at, last_active_at, archived_at, group_key, official, scam, impersonation, banned_at,
           messages_24h, name_key, symbol_key, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (group_id) DO UPDATE SET name = excluded.name, origin = excluded.origin,
           visibility = excluded.visibility, owner_id = excluded.owner_id,
           member_count = excluded.member_count, last_active_at = excluded.last_active_at,
           archived_at = excluded.archived_at, group_key = excluded.group_key,
           official = excluded.official, scam = excluded.scam,
           impersonation = excluded.impersonation, banned_at = excluded.banned_at,
           messages_24h = excluded.messages_24h,
           name_key = excluded.name_key, symbol_key = excluded.symbol_key, version = excluded.version
         WHERE excluded.version > group_directory.version`,
      )
      .bind(
        projection.groupId,
        projection.name,
        projection.origin,
        projection.visibility,
        projection.ownerId,
        projection.memberCount,
        projection.createdAt,
        projection.lastActiveAt,
        projection.archivedAt,
        projection.groupKey ?? null,
        projection.official === true ? 1 : 0,
        projection.scam === true ? 1 : 0,
        projection.impersonation === true ? 1 : 0,
        projection.bannedAt ?? null,
        projection.messages24h ?? 0,
        projection.nameKey ?? "",
        projection.symbolKey ?? "",
        projection.version,
      )
      .run();
    return;
  }
  if (projection.role === null || projection.joinedAt === null) {
    await db
      .prepare("DELETE FROM group_memberships WHERE user_id = ? AND group_id = ? AND version < ?")
      .bind(projection.userId, projection.groupId, projection.version)
      .run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO group_memberships (user_id, group_id, role, joined_at, timed_out_until, version)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, group_id) DO UPDATE SET role = excluded.role,
         joined_at = excluded.joined_at, timed_out_until = excluded.timed_out_until,
         version = excluded.version
       WHERE excluded.version > group_memberships.version`,
    )
    .bind(
      projection.userId,
      projection.groupId,
      projection.role,
      projection.joinedAt,
      projection.timedOutUntil ?? null,
      projection.version,
    )
    .run();
}
