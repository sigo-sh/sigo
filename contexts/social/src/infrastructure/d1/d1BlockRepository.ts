import type { BlockRepository } from "../../application/blocks/userBlocks";

/** 只描述适配器用到的 D1 能力（同 users 的 `UserD1Session`），Cloudflare Env 不进应用层。 */
export interface SocialD1Statement {
  bind(...values: unknown[]): SocialD1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ readonly results: readonly T[] }>;
  run(): Promise<unknown>;
}

export interface SocialD1Session {
  prepare(sql: string): SocialD1Statement;
}

/** batch 的单条结果：只用到 `meta.changes`（条件写按它判冲突）。 */
export interface SocialD1BatchResult {
  readonly meta: { readonly changes: number };
}

/**
 * 需要原子多语句写的适配器用这个：D1 `batch` = 一个事务、一次 subrequest，任一语句报错整批回滚。
 */
export interface SocialD1BatchSession extends SocialD1Session {
  batch(statements: SocialD1Statement[]): Promise<readonly SocialD1BatchResult[]>;
}

/** 两人之间任一方向的关注：`?1` / `?2` 是两端。 */
const FOLLOW_EXISTS = "EXISTS (SELECT 1 FROM user_follows WHERE follower_id=?1 AND followee_id=?2)";

/**
 * 删 `?1 → ?2` 这条关注并回退双方计数的语句（先扣计数、再删边，同一 batch 内条件按删前状态求值）。
 * 关注写路径与屏蔽清理共用；计数按 `MAX(…,0)` 扣，存量计数漂移时不因 CHECK 让整批失败（cron / 导出脚本对账）。
 */
export function followRemovalStatements(
  db: SocialD1Session,
  followerId: string,
  followeeId: string,
): SocialD1Statement[] {
  return [
    db
      .prepare(
        `UPDATE user_social_counters SET following_count=MAX(following_count-1,0) WHERE user_id=?1 AND ${FOLLOW_EXISTS}`,
      )
      .bind(followerId, followeeId),
    db
      .prepare(
        `UPDATE user_social_counters SET followers_count=MAX(followers_count-1,0) WHERE user_id=?2 AND ${FOLLOW_EXISTS}`,
      )
      .bind(followerId, followeeId),
    db
      .prepare("DELETE FROM user_follows WHERE follower_id=?1 AND followee_id=?2")
      .bind(followerId, followeeId),
  ];
}

export function createD1BlockRepository(db: SocialD1BatchSession): BlockRepository {
  return {
    async has(blockerId, blockedId) {
      return (
        (await db
          .prepare("SELECT 1 AS present FROM user_blocks WHERE blocker_id=? AND blocked_id=?")
          .bind(blockerId, blockedId)
          .first<{ present: number }>()) !== null
      );
    },
    // 屏蔽记录与双向关注清理同一事务（ADR-0235 决策 2）：清理在前，屏蔽写入在后，触发器挡住之后的关注。
    async add(blockerId, blockedId, now) {
      await db.batch([
        ...followRemovalStatements(db, blockerId, blockedId),
        ...followRemovalStatements(db, blockedId, blockerId),
        db
          .prepare(
            "INSERT INTO user_blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?) ON CONFLICT(blocker_id,blocked_id) DO NOTHING",
          )
          .bind(blockerId, blockedId, now),
      ]);
    },
    async remove(blockerId, blockedId) {
      await db
        .prepare("DELETE FROM user_blocks WHERE blocker_id=? AND blocked_id=?")
        .bind(blockerId, blockedId)
        .run();
    },
    async list(blockerId, limit) {
      const { results } = await db
        .prepare(
          "SELECT blocked_id AS user_id, created_at FROM user_blocks WHERE blocker_id=? ORDER BY created_at DESC LIMIT ?",
        )
        .bind(blockerId, limit)
        .all<{ user_id: string; created_at: string }>();
      return results.map((row) => ({ userId: row.user_id, createdAt: row.created_at }));
    },
  };
}
