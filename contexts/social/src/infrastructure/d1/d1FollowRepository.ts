import type {
  FollowCounts,
  FollowDirection,
  FollowRepository,
} from "../../application/follows/userFollows";
import {
  followRemovalStatements,
  type SocialD1BatchSession,
  type SocialD1Session,
} from "./d1BlockRepository";

/** D1 单条语句最多绑定 100 个参数；计数批量读按此分块。 */
const D1_MAX_PARAMETERS = 100;

/** 写入 `?1 → ?2` 的前提：边还不存在，且两人之间任一方向都没有屏蔽。 */
const FOLLOW_INSERTABLE = `NOT EXISTS (SELECT 1 FROM user_follows WHERE follower_id=?1 AND followee_id=?2)
  AND NOT EXISTS (SELECT 1 FROM user_blocks
    WHERE (blocker_id=?1 AND blocked_id=?2) OR (blocker_id=?2 AND blocked_id=?1))`;

/**
 * 关注图（ADR-0235 决策 2，SIGLA-1933）：边与计数同一 batch 原子写。条件写按 batch 内各语句执行前的状态求值，
 * 所以计数语句排在边写入之前。屏蔽判断在 SQL 里以 NOT EXISTS 写，`user_follows_not_blocked` 触发器兜底。
 */
export function createD1FollowRepository(db: SocialD1BatchSession): FollowRepository {
  return {
    async has(followerId, followeeId) {
      return (
        (await db
          .prepare("SELECT 1 AS present FROM user_follows WHERE follower_id=? AND followee_id=?")
          .bind(followerId, followeeId)
          .first<{ present: number }>()) !== null
      );
    },
    async add(followerId, followeeId, now) {
      await db.batch([
        db
          .prepare(
            `INSERT INTO user_social_counters(user_id,following_count) SELECT ?1,1 WHERE ${FOLLOW_INSERTABLE}
            ON CONFLICT(user_id) DO UPDATE SET following_count=following_count+1`,
          )
          .bind(followerId, followeeId),
        db
          .prepare(
            `INSERT INTO user_social_counters(user_id,followers_count) SELECT ?2,1 WHERE ${FOLLOW_INSERTABLE}
            ON CONFLICT(user_id) DO UPDATE SET followers_count=followers_count+1`,
          )
          .bind(followerId, followeeId),
        db
          .prepare(
            `INSERT INTO user_follows(follower_id,followee_id,created_at) SELECT ?1,?2,?3 WHERE ${FOLLOW_INSERTABLE}
            ON CONFLICT(follower_id,followee_id) DO NOTHING`,
          )
          .bind(followerId, followeeId, now),
      ]);
    },
    async remove(followerId, followeeId) {
      await db.batch(followRemovalStatements(db, followerId, followeeId));
    },
    async list(userId, direction, limit, after) {
      // 列名只从封闭的领域方向选择，不把用户输入拼进 SQL。
      const { owner, peer } = followColumns(direction);
      const sql =
        `SELECT ${peer} AS peer_id, created_at FROM user_follows WHERE ${owner}=?` +
        (after ? ` AND (created_at,${peer}) < (?,?)` : "") +
        ` ORDER BY created_at DESC, ${peer} DESC LIMIT ?`;
      const values = after ? [userId, after.followedAt, after.peerId, limit] : [userId, limit];
      const { results } = await db
        .prepare(sql)
        .bind(...values)
        .all<{ peer_id: string; created_at: string }>();
      return results.map((row) => ({ peerId: row.peer_id, followedAt: row.created_at }));
    },
    counts: (userIds) => readFollowCounts(db, userIds),
  };
}

function followColumns(direction: FollowDirection) {
  return direction === "followers"
    ? ({ owner: "followee_id", peer: "follower_id" } as const)
    : ({ owner: "follower_id", peer: "followee_id" } as const);
}

/** 批量读 `user_social_counters`；只读计数时不需要 batch 能力（users 的资料读面经它取关注数）。 */
export async function readFollowCounts(
  db: SocialD1Session,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, FollowCounts>> {
  const unique = [...new Set(userIds)];
  const counts = new Map<string, FollowCounts>();
  for (let start = 0; start < unique.length; start += D1_MAX_PARAMETERS) {
    const chunk = unique.slice(start, start + D1_MAX_PARAMETERS);
    const { results } = await db
      .prepare(
        `SELECT user_id, followers_count, following_count FROM user_social_counters
        WHERE user_id IN (${chunk.map(() => "?").join(",")})`,
      )
      .bind(...chunk)
      .all<{ user_id: string; followers_count: number; following_count: number }>();
    for (const row of results)
      counts.set(row.user_id, { followers: row.followers_count, following: row.following_count });
  }
  return counts;
}
